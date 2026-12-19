/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { arrForEach, asString, isArray, isNullOrUndefined, isString, isUnsafePropKey, objKeys, strTrim } from "@nevware21/ts-utils";
import { ITripwireConfig } from "../interfaces/ITripwireConfig";
import { ILoadedConfig } from "../interfaces/ILoadedConfig";
import { IConfigLoader } from "../interfaces/IConfigLoader";
import { _userError } from "../internal/userError";
import { parseAllowedHost } from "../server/hostNames";
import { mergeBrowserThemeValues, parseBrowserTheme } from "../shared/browserTheme";

/*
 * ---------------------------------------------------------------------------
 * Config file names searched in each directory (in priority order; later
 * entries in this array win when multiple are present in the same directory).
 * ---------------------------------------------------------------------------
 */
const CONFIG_FILE_NAMES = [
    ".tripwirerc",
    ".tripwirerc.json",
    ".tripwirerc.js",
    ".tripwirerc.cjs",
    "tripwire.config.json",
    "tripwire.config.js",
    "tripwire.config.cjs"
];

/*
 * ---------------------------------------------------------------------------
 * Helpers
 * ---------------------------------------------------------------------------
 */

/**
 * Blanks the `// ...` and `/* ... *\/` comments of a JSON text, so that a config file can explain
 * itself. A string is matched whole, so that neither the `//` of a URL nor the `/**\/` of a glob in one is
 * taken for a comment, and what is blanked keeps its length and its line breaks, so that the position
 * JSON.parse gives for a mistake is the file's own.
 */
function _stripJsonComments(text: string): string {
    return text.replace(/"(?:[^"\\\n]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match) => {
        return match.charAt(0) === "\"" ? match : match.replace(/[^\r\n]/g, " ");
    });
}

/** The text of a config file, without the byte order mark an editor may start it with. */
function _readText(filePath: string): string {
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    const text = fs.readFileSync(filePath, "utf8");

    return text.charCodeAt(0) === 0xFEFF ? text.substring(1) : text;
}

function _tryReadJson(filePath: string): ITripwireConfig | null {
    try {
        return JSON.parse(_stripJsonComments(_readText(filePath))) as ITripwireConfig;
    } catch (e: any) {
        throw _userError(
            "Failed to parse tripwire config file '" + filePath + "': " +
            (e && e.message ? e.message : String(e))
        );
    }
}

function _tryRequireJs(filePath: string): ITripwireConfig | null {
    try {
        // eslint-disable-next-line security/detect-non-literal-require, @typescript-eslint/no-var-requires
        const loaded = require(filePath);
        return (loaded && loaded.default ? loaded.default : loaded) as ITripwireConfig;
    } catch (e: any) {
        throw _userError(
            "Failed to load tripwire config file '" + filePath + "': " +
            (e && e.message ? e.message : String(e))
        );
    }
}

function _loadFile(filePath: string): ITripwireConfig | null {
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    if (!fs.existsSync(filePath)) {
        return null;
    }

    const ext = path.extname(filePath).toLowerCase();

    if (ext === ".json" || ext === "" /* .tripwirerc */) {
        // If the file starts with `{`, after any comments, treat it as JSON; otherwise try require(). A
        // .json file is JSON whatever it starts with: the error then says what is wrong with it.
        const start = strTrim(_stripJsonComments(_readText(filePath))).charAt(0);
        if (ext === ".json" || start === "{" || start === "[") {
            return _tryReadJson(filePath);
        }
        // Fall through to require() for RC files written as JS
    }

    return _tryRequireJs(filePath);
}

/**
 * Walk from `dir` to filesystem root and collect config files.
 * Returns an array of `{ dir, filePath, priority }` sorted so that files
 * further from cwd come first (lowest priority).
 */
function _collectFromTree(dir: string): ILoadedConfig[] {
    const collected: ILoadedConfig[] = [];
    let current = path.resolve(dir);

    // eslint-disable-next-line no-constant-condition
    while (true) {
        /*
         * Search all candidate file names; if multiple exist in the same dir,
         * the last one in CONFIG_FILE_NAMES (highest-priority name) wins.
         */
        let best: { filePath: string; config: ITripwireConfig } | null = null;
        for (let ni = 0; ni < CONFIG_FILE_NAMES.length; ni++) {
            const candidate = path.join(current, CONFIG_FILE_NAMES[ni]);
            const loaded = _loadFile(candidate);
            if (loaded !== null) {
                best = { filePath: candidate, config: loaded };
                // Don't break — keep scanning so later (higher-priority) names win
            }
        }

        if (best) {
            collected.unshift({ filePath: best.filePath, config: best.config });
        }

        const parent = path.dirname(current);
        if (parent === current) {
            // Reached filesystem root
            break;
        }
        current = parent;
    }

    return collected;
}

function _collectFromHome(): ILoadedConfig[] {
    const home = os.homedir();
    if (!home) {
        return [];
    }

    const candidates = [
        path.join(home, ".tripwirerc"),
        path.join(home, ".tripwirerc.json"),
        path.join(home, ".tripwirerc.js"),
        path.join(home, ".config", "tripwire", ".tripwirerc"),
        path.join(home, ".config", "tripwire", "tripwire.config.json"),
        path.join(home, ".config", "tripwire", "tripwire.config.js")
    ];

    for (let lp = 0; lp < candidates.length; lp++) {
        const loaded = _loadFile(candidates[lp]);
        if (loaded !== null) {
            return [{ filePath: candidates[lp], config: loaded }];
        }
    }

    return [];
}

/*
 * ---------------------------------------------------------------------------
 * Default IConfigLoader implementation
 * ---------------------------------------------------------------------------
 */

/**
 * Default {@link IConfigLoader}.
 *
 * Search strategy (from lowest to highest priority):
 *  1. User home directory (`~/.tripwirerc`, `~/.config/tripwire/...`)
 *  2. Repository root / filesystem ancestors of `startDir`
 *  3. `startDir` itself (and immediate parents as we walk toward root)
 *
 * The caller receives the list sorted lowest→highest priority so it can
 * merge with `Object.assign` / spread and later entries win.
 */
export class DefaultConfigLoader implements IConfigLoader {
    load(startDir: string): ILoadedConfig[] {
        const fromHome = _collectFromHome();
        const fromTree = _collectFromTree(startDir);

        /*
         * Home config has lowest priority; tree configs increase in priority
         * as they approach startDir (fromTree[0] = root, last = cwd).
         */
        return [...fromHome, ...fromTree];
    }
}

/*
 * ---------------------------------------------------------------------------
 * Merging helpers
 * ---------------------------------------------------------------------------
 */

/**
 * A setting left unset: undefined (as a JavaScript config's unset environment variable gives), null
 * or "".
 */
function _isUnset(value: any): boolean {
    return isNullOrUndefined(value) || value === "";
}

/**
 * Merges an ordered list of loaded configs (index 0 = lowest priority) into a
 * single {@link ITripwireConfig}.  Array-valued keys (grep, ignore, spec, require, allowedHosts)
 * are concatenated rather than replaced so that each level can add to the list, and
 * `browserTheme` is merged part by part, so a home config's "colorblind" survives a
 * project's "125%".
 *
 * A `browserTheme`, `browserStyle` or list left unset (see _isUnset) keeps the farther configs'
 * value, and a list given as a single value is a list of one.
 *
 * A `browserTheme`, `browserStyle` or `allowedHosts` entry the run would refuse is refused here,
 * naming the file it is in: configs come from the home folder and every folder up to the project's,
 * and once merged there is no telling which one a value came from.
 */
export function mergeConfigs(configs: ILoadedConfig[]): ITripwireConfig {
    const ARRAY_KEYS = new Set(["grep", "ignore", "spec", "require", "allowedHosts"]);
    const result: any = {};

    for (let lp = 0; lp < configs.length; lp++) {
        const c: any = configs[lp].config || {};
        const where = "the tripwire config file '" + (configs[lp].filePath || "(unnamed)") + "'";
        const themeError = c.browserTheme !== undefined ? parseBrowserTheme(c.browserTheme).error : undefined;
        if (themeError) {
            throw _userError("Invalid browserTheme value in " + where + ": " + themeError);
        }

        if (!_isUnset(c.browserStyle) && !/^(classic|slate)$/i.test(asString(c.browserStyle))) {
            throw _userError("Invalid browserStyle value in " + where + ": " + c.browserStyle + " (expected classic or slate)");
        }

        if (!_isUnset(c.allowedHosts)) {
            arrForEach(isArray(c.allowedHosts) ? c.allowedHosts : [ c.allowedHosts ], (entry) => {
                // An unset or blank entry (a JavaScript config's unset or empty environment variable) is no
                // value, as a blank name among --allowed-host's is not (parseArgs skips it too)
                const hostError = _isUnset(entry) || (isString(entry) && !strTrim(entry)) ? undefined : parseAllowedHost(entry).error;
                if (hostError) {
                    throw _userError("Invalid allowedHosts entry in " + where + ": " + hostError);
                }
            });
        }

        const keys = objKeys(c);
        for (let kp = 0; kp < keys.length; kp++) {
            const k = keys[kp];
            if (isUnsafePropKey(k)) {
                // "__proto__" in a JSON config is a key like any other, which set here would change
                // the merged config's prototype instead
                continue;
            }

            const value = c[k];
            if (ARRAY_KEYS.has(k)) {
                if (!_isUnset(value)) {
                    result[k] = (result[k] || []).concat(isArray(value) ? value : [ value ]);
                }
            } else if (k === "browserTheme") {
                // mergeBrowserThemeValues keeps the farther theme's parts for a null or "" one
                if (value !== undefined) {
                    result[k] = result[k] !== undefined ? mergeBrowserThemeValues(result[k], value) : value;
                }
            } else if (k === "browserStyle") {
                if (!_isUnset(value)) {
                    result[k] = value;
                }
            } else {
                result[k] = value;
            }
        }
    }

    return result as ITripwireConfig;
}

/*
 * ---------------------------------------------------------------------------
 * Convenience
 * ---------------------------------------------------------------------------
 */

/**
 * Load and merge all tripwire config files visible from `cwd` using the
 * default search strategy.  Returns an empty object when no config is found.
 */
export function loadConfig(cwd: string, loader?: IConfigLoader): ITripwireConfig {
    const active = loader || new DefaultConfigLoader();
    const loaded = active.load(cwd);
    return mergeConfigs(loaded);
}
