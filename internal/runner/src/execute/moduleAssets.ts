/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { GenMapping, addMapping, setSourceContent, toEncodedMap } from "@jridgewell/gen-mapping";
import { TraceMap, eachMapping, sourceContentFor } from "@jridgewell/trace-mapping";
import { arrForEach, objKeys } from "@nevware21/ts-utils";
import { _findInlineMap, _withoutMapComment } from "./inlineMap";
import { IServedModule } from "./stackPositions";

/**
 * The parameters of the function each module is wrapped in, which are what it has in place of Node's.
 */
export const _MODULE_PARAMS = "require, module, exports, global, globalThis, window, self, __filename, __dirname";

/**
 * Counts newline characters in `text` -- used to track exactly which generated line each
 * module's wrapped block starts/ends on within the composite bundle, so `eachMapping`'s
 * per-module (pre-wrap) generated line numbers can be translated into the bundle's own.
 */
function _countNewlines(text: string): number {
    let count = 0;
    for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) === 10) {
            count++;
        }
    }
    return count;
}

/**
 * A module served at a URL ending `.ts` (mirroring its real project path, same as everything
 * else in this registry) with an *inline* source map is indistinguishable, to a browser or
 * DevTools, from the actual authored TypeScript it claims to map back to -- both the network
 * resource and the source map's own `sources` entry are "module.test.ts". DevTools picked the
 * former (the transpiled JS actually fetched over the network) rather than resolving through
 * to the mapped original. Splitting the map out to its own `<served-url>.map` resource --
 * exactly how a normal `tsc`/webpack build serves `foo.js` + `foo.js.map` -- gives the two
 * sides genuinely distinct URLs to resolve between (the caller is responsible for actually
 * renaming the served URL's extension to `.js`; see `_toAssetUrl` in execute.ts).
 *
 * Also shifts the extracted map's `mappings` down by one line to account for the
 * `__tripwireDefine__` wrapper prologue this module is about to be prefixed with (mappings
 * encode line position implicitly via `;`-separated groups, not explicit line numbers --
 * prepending a single bare `;` is an "empty line" that shifts everything after it down by
 * exactly one line, with no other changes needed).
 *
 * `sourcesContent` is kept embedded (tried removing it, on the theory that Chrome's
 * Authored/Deployed grouping was misclassifying the mapped original because of it -- forcing
 * a live fetch of `sources[0]` instead. Confirmed that wasn't actually what was driving the
 * grouping behavior, so reverted: keeping it embedded avoids the extra network round-trip
 * DevTools would otherwise need per file).
 *
 * @returns The module's JS text with the inline `sourceMappingURL` comment removed (the
 * caller appends its own external reference instead), and the shifted map object -- or
 * `map: null` when the source had no inline map to begin with (eg. a puppeteer/headless
 * launch without --coverage, which skips source map generation entirely -- see
 * `generateSourceMaps` in execute.ts).
 */
function _extractAndShiftInlineSourceMap(source: string): { jsWithoutInlineMap: string, map: any | null } {
    const inline = _findInlineMap(source);
    if (!inline) {
        return { jsWithoutInlineMap: source, map: null };
    }

    inline.map.mappings = ";" + (inline.map.mappings || "");

    return { jsWithoutInlineMap: source.slice(0, inline.index), map: inline.map };
}

/**
 * Server-side, every module is tracked by its resolved absolute filesystem path (`moduleId`)
 * -- coverage instrumentation's reachability walk, its external-map-file lookups, and nyc's
 * report generation all depend on that. But that absolute path (machine-specific, and on
 * Windows carrying an inconsistently-cased drive letter -- see execute.ts's `_toModuleAssetUrl`
 * docs) has no business appearing in anything actually sent to the browser. So this gives the text of
 * the last argument of a module's `__tripwireDefine__(...)` call, what each module it requires is
 * by the name it has it by, with the URL that one is registered under: `, {"./b":"/src/b.js"}`, or
 * nothing for a module that requires none that is served. The module's own text is served as it is.
 */
function _requiresArg(requires: Record<string, string> | undefined, moduleUrls: Record<string, string>): string {
    const urls: Record<string, string> = {};
    arrForEach(objKeys(requires || {}), (spec) => {
        const url = moduleUrls[requires[spec]];
        if (url) {
            urls[spec] = url;
        }
    });

    return objKeys(urls).length ? ", " + JSON.stringify(urls) : "";
}

/**
 * Wraps every module's (possibly coverage-instrumented) source text in a self-registering
 * `__tripwireDefine__(id, factory, requires)` call and stores the result keyed by the URL it will
 * be served at. Both the registration id and those of the modules it requires are clean,
 * URL-mirroring ones (see `_requiresArg`) -- the require-graph the client actually sees never
 * contains a raw absolute filesystem path.
 *
 * This is the single place the eval-free loading model's factory wrapper is introduced --
 * everything upstream (transpile, coverage instrumentation) is unaware that wrapping happens at
 * all. Must run strictly *after* coverage instrumentation, never before.
 *
 * @param served - Added to: where each module is in what is served.
 * @param requires - What each module it requires is, for each module, by the name it has it by.
 */
export function _buildModuleAssetRegistry(
    instrumentedModules: Record<string, string>,
    moduleUrls: Record<string, string>,
    served?: IServedModule[],
    requires?: Record<string, Record<string, string>>
): Record<string, string> {
    const registry: Record<string, string> = {};

    const moduleIds = Object.keys(instrumentedModules);
    for (let lp = 0; lp < moduleIds.length; lp++) {
        const moduleId = moduleIds[lp];
        const url = moduleUrls[moduleId];
        if (!url) {
            continue;
        }

        const { jsWithoutInlineMap, map } = _extractAndShiftInlineSourceMap(instrumentedModules[moduleId]);

        let body = jsWithoutInlineMap;
        if (map) {
            // A relative (bare-filename) reference resolves against the served script's own
            // URL, same as any normal external source map -- no need to compute a full path.
            const mapUrl = url + ".map";
            const mapBaseName = mapUrl.slice(mapUrl.lastIndexOf("/") + 1);
            body += "\n//# sourceMappingURL=" + mapBaseName;

            // Tried explicitly setting sourceRoot to this module's own served directory (on
            // the theory it might help DevTools' Authored/Deployed classification) -- it
            // actively broke DevTools' file tree instead (the "group by folder" view stopped
            // showing the TS at all, and the "group by file" view showed sourceRoot appended
            // onto the real folder, eg. a garbled "adapters/test/src/assert/adapters" node).
            // Left unset: `sources` (a bare filename) already resolves correctly relative to
            // this map's own URL without it -- an empty/absent sourceRoot is also what tsc
            // itself emits by default.

            registry[mapUrl] = JSON.stringify(map);
        }

        if (served) {
            served.push({ moduleId, url, firstLine: 2, lines: _countNewlines(body) + 1, code: instrumentedModules[moduleId] });
        }

        registry[url] = "__tripwireDefine__(" + JSON.stringify(url) + ", function(" + _MODULE_PARAMS + ") {\n"
            + body
            + "\n}" + _requiresArg(requires && requires[moduleId], moduleUrls) + ");\n";
    }

    return registry;
}

/**
 * Alternate to `_buildModuleAssetRegistry`: wraps and self-registers every module exactly
 * the same way (same `__tripwireDefine__(id, factory, requires)` call), but
 * concatenates them all into a single string instead of a per-module URL registry -- so the
 * whole graph can be served as one network resource (one `<script src>` / `importScripts()`
 * call) rather than one per module. Selected via `--bundle`/`ITripwireConfig.bundle`; see its
 * doc comment for the tradeoff this makes.
 *
 * Registration order doesn't matter (and isn't dependency-sorted here): every module's
 * factory is a self-registering closure that's only *invoked* later, lazily, when something
 * actually `require()`s it -- the same client-side loader (`installDefineRegistry`/
 * `createRequire` in `../shared/moduleLoader.ts`) used for the per-module registry works completely
 * unmodified against a bundle, since it only cares about the `id -> factory` registration,
 * never about which script tag or network request delivered it.
 *
 * Rather than dropping every module's own map (a naive concatenation can only honor the
 * *last* trailing `sourceMappingURL` comment in a file), this builds one composite map for
 * the whole bundle: each module's own mappings are copied in, with their generated line
 * numbers shifted by exactly where that module's wrapped block lands in the final bundle
 * text (tracked precisely via `_countNewlines` as each block is appended), and each
 * module's own served URL used as its `sources[]` entry so DevTools' file tree still shows
 * real, individually-breakpointable per-module source -- same fidelity as `--no-bundle`,
 * just delivered as one network resource/one `.map` instead of many. Skipped entirely (no
 * `.map` in the return value) when no module actually has an inline map to begin with (eg.
 * neither `--coverage` nor `--source-maps` was requested -- see `generateSourceMaps` in
 * execute.ts), so a plain speed-only bundle run pays nothing extra for this.
 *
 * @param served - Added to: where each module is in what is served.
 * @param requires - What each module it requires is, for each module, by the name it has it by.
 */
export function _buildBundledModuleAsset(
    instrumentedModules: Record<string, string>,
    moduleUrls: Record<string, string>,
    bundleUrl: string,
    served?: IServedModule[],
    requires?: Record<string, Record<string, string>>
): { code: string, map: string | null } {
    const genMap = new GenMapping({ file: bundleUrl.slice(bundleUrl.lastIndexOf("/") + 1) });
    let bundleText = "";
    let nextGeneratedLine = 1;
    let sawMap = false;

    const moduleIds = Object.keys(instrumentedModules);
    for (let lp = 0; lp < moduleIds.length; lp++) {
        const moduleId = moduleIds[lp];
        const url = moduleUrls[moduleId];
        if (!url) {
            continue;
        }

        const source = instrumentedModules[moduleId];
        const inline = _findInlineMap(source);

        // Not even a package's own reference to the map beside it: each module's map is in the bundle's
        const body = _withoutMapComment(source);

        const prologue = "__tripwireDefine__(" + JSON.stringify(url) + ", function(" + _MODULE_PARAMS + ") {\n";
        bundleText += prologue;
        nextGeneratedLine += _countNewlines(prologue);
        const bodyStartLine = nextGeneratedLine;

        bundleText += body;
        nextGeneratedLine += _countNewlines(body);

        const epilogue = (body.length && body.charCodeAt(body.length - 1) === 10 ? "" : "\n") + "}" + _requiresArg(requires && requires[moduleId], moduleUrls) + ");\n";
        bundleText += epilogue;
        nextGeneratedLine += _countNewlines(epilogue);

        if (served) {
            served.push({ moduleId, url: bundleUrl, firstLine: bodyStartLine, lines: nextGeneratedLine - bodyStartLine, code: instrumentedModules[moduleId] });
        }

        if (inline) {
            try {
                const moduleTrace = new TraceMap(inline.map);
                // A composite map needs one clean, unambiguous source name per module (many
                // modules can share the same bare filename, eg. several "index.ts" -- the
                // per-module external-map approach avoids this by giving each its own .map
                // file/directory instead). The module's own served URL, restored to a .ts
                // extension for the "Authored" tree, is already unique project-wide.
                const sourceName = url.replace(/\.js$/i, ".ts");
                let contentCopied = false;

                eachMapping(moduleTrace, (m) => {
                    if (m.source == null) {
                        return;
                    }

                    sawMap = true;
                    if (!contentCopied) {
                        const content = sourceContentFor(moduleTrace, m.source);
                        if (content != null) {
                            setSourceContent(genMap, sourceName, content);
                        }
                        contentCopied = true;
                    }

                    addMapping(genMap, {
                        generated: { line: bodyStartLine + (m.generatedLine - 1), column: m.generatedColumn },
                        source: sourceName,
                        original: { line: m.originalLine, column: m.originalColumn },
                        name: m.name || undefined
                    } as any);
                });
            } catch (e) {
                // Best-effort: this module's block still executes correctly (only its own
                // DevTools mapping is lost) -- never abort the whole bundle over a malformed
                // per-module map.
            }
        }
    }

    if (!sawMap) {
        return { code: bundleText, map: null };
    }

    const mapUrl = bundleUrl + ".map";
    const mapBaseName = mapUrl.slice(mapUrl.lastIndexOf("/") + 1);
    bundleText += "//# sourceMappingURL=" + mapBaseName + "\n";

    return { code: bundleText, map: JSON.stringify(toEncodedMap(genMap)) };
}
