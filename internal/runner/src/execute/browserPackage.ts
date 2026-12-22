/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as path from "path";
import { arrForEach, isArray, isObject, isString, objForEachKey, objHasOwnProperty, strEndsWith, strIndexOf, strReplace, strStartsWith, strSubstring } from "@nevware21/ts-utils";
import { _normalizePath } from "../internal/normalizePath";

/**
 * Which file of a package a page is to be given, as its package.json says: the "browser" condition of its
 * "exports", or its "browser" field, as webpack, rollup and browserify read them. A package whose main file
 * needs Node.js often has another for a browser, or names the modules a browser is to be given without.
 */

interface IPackage {
    dir: string;
    json: any;
}

// By folder: the package.json of each, or null. Dropped as a module graph is built (see clearPackageCache)
let _packageJsons: { [dir: string]: any } = {};

/** Drops what was read of each package.json, so that the next module graph sees them as they are now. */
export function clearPackageCache(): void {
    _packageJsons = {};
}

export function _isFile(filePath: string): boolean {
    try {
        // eslint-disable-next-line security/detect-non-literal-fs-filename
        return fs.statSync(filePath).isFile();
    } catch (e) {
        return false;
    }
}

function _readPackage(dir: string): any {
    if (!objHasOwnProperty(_packageJsons, dir)) {
        let json: any = null;
        try {
            // eslint-disable-next-line security/detect-non-literal-fs-filename
            json = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
        } catch (e) {
            // None there, or not one that can be read
        }

        _packageJsons[dir] = json;
    }

    return _packageJsons[dir];
}

/** The package a file is in: the nearest folder above it whose package.json names one. */
function _packageOf(filePath: string): IPackage | null {
    let dir = path.dirname(filePath);

    for (;;) {
        const json = _readPackage(dir);
        if (json && json.name) {
            return { dir: dir, json: json };
        }

        const parent = path.dirname(dir);
        if (parent === dir) {
            return null;
        }

        dir = parent;
    }
}

/**
 * Whether a file is an ES module, which the page cannot be given: every module is served as a script. Told
 * by its text, as a package's script build may be in a folder whose package.json says "type": "module".
 */
function _isEsModule(filePath: string): boolean {
    try {
        // eslint-disable-next-line security/detect-non-literal-fs-filename
        const source = fs.readFileSync(filePath, "utf8");

        return /(?:^|[;}])[ \t]*(?:import(?:[ \t]+[\w*{$]|[ \t]*["'{*])|export(?:[ \t]+(?:default|const|let|var|function|async|class)\b|[ \t]*[{*]))/m.test(source);
    } catch (e) {
        return false;
    }
}

function _isScript(filePath: string | null): boolean {
    return !!filePath && _isFile(filePath) && !_isEsModule(filePath);
}

/** The file a path in a package.json names, which may leave out its extension or name a folder. */
function _packageFile(dir: string, name: string): string | null {
    const base = path.resolve(dir, name);
    let result: string | null = null;
    arrForEach([ base, base + ".js", base + ".cjs", base + ".json", path.join(base, "index.js") ], (candidate) => {
        if (_isFile(candidate)) {
            result = candidate;

            return -1;
        }
    });

    return result;
}

/** What one "exports" target names, for a set of conditions: a path in the package, or null. */
function _exportsTarget(target: any, conditions: string[]): string | null {
    let result: string | null = null;

    if (isString(target)) {
        result = target;
    } else if (isArray(target)) {
        arrForEach(target, (entry) => {
            result = _exportsTarget(entry, conditions);

            return result ? -1 : undefined;
        });
    } else if (isObject(target)) {
        // The first that applies, in the order the package gives them
        objForEachKey(target, (key) => {
            if (key === "default" || conditions.indexOf(key) !== -1) {
                result = _exportsTarget((target as any)[key], conditions);

                return result ? -1 : undefined;
            }
        });
    }

    return result;
}

/** What a package's "exports" give a subpath of it ("." for the package itself), or null. */
function _fromExports(pkg: IPackage, subpath: string, conditions: string[]): string | null {
    const exportsField = pkg.json.exports;
    let target: any;
    let star = "";

    if (isString(exportsField) || isArray(exportsField)) {
        target = subpath === "." ? exportsField : undefined;
    } else if (isObject(exportsField)) {
        let hasPaths = false;
        objForEachKey(exportsField, (key) => {
            hasPaths = strStartsWith(key, ".");

            return -1;
        });

        if (!hasPaths) {
            target = subpath === "." ? exportsField : undefined;
        } else if (objHasOwnProperty(exportsField, subpath)) {
            target = (exportsField as any)[subpath];
        } else {
            // "./lib/*": the longest that applies
            let matched = "";
            objForEachKey(exportsField, (key) => {
                const pos = strIndexOf(key, "*");
                const start = pos === -1 ? "" : strSubstring(key, 0, pos);
                const end = pos === -1 ? "" : strSubstring(key, pos + 1);
                if (start && key.length > matched.length && subpath.length >= key.length && strStartsWith(subpath, start) && strEndsWith(subpath, end)) {
                    matched = key;
                    star = strSubstring(subpath, start.length, subpath.length - end.length);
                    target = (exportsField as any)[key];
                }
            });
        }
    }

    const name = target ? _exportsTarget(target, conditions) : null;

    return name ? _packageFile(pkg.dir, star ? strReplace(name, /\*/g, () => star) : name) : null;
}

/**
 * What a package's "browser" map gives in place of one of its files, or of a module one of them requires:
 * a file, false for a module of nothing, or undefined when the map does not name it.
 */
function _fromBrowserMap(pkg: IPackage, request: string): string | false | undefined {
    const map = pkg.json.browser;
    let result: string | false | undefined;

    if (isObject(map) && !isArray(map)) {
        const isFile = path.isAbsolute(request);
        objForEachKey(map, (key) => {
            const matches = isFile
                ? strStartsWith(key, ".") && _normalizePath(_packageFile(pkg.dir, key) || "") === _normalizePath(request)
                : key === request;
            if (matches) {
                const value = (map as any)[key];
                result = isString(value) ? value : (value === false ? false : undefined);

                return -1;
            }
        });
    }

    return result;
}

/** A value of a "browser" map as the file it names, or false. */
function _browserMapFile(pkg: IPackage, value: string | false): string | false {
    if (value === false) {
        return false;
    }

    if (strStartsWith(value, ".")) {
        return _packageFile(pkg.dir, value) || false;
    }

    // The name of another module, or a path in the package without its "./"
    return _packageFile(pkg.dir, value) || require.resolve(value, { paths: [ pkg.dir ] });
}

/**
 * What the package of the module that requires it gives a browser in place of a module: a file, false for
 * a module of nothing, or undefined when it says nothing of it.
 * @param spec - What is required: a package's name, or a module of Node's.
 * @param moduleId - The file of the module that requires it.
 */
export function _ownBrowserReplacement(spec: string, moduleId: string): string | false | undefined {
    const pkg = strStartsWith(spec, ".") || path.isAbsolute(spec) ? null : _packageOf(moduleId);
    const value = pkg ? _fromBrowserMap(pkg, spec) : undefined;

    return pkg && value !== undefined ? _browserMapFile(pkg, value) : undefined;
}

/**
 * The file of a package that a browser is to be given for what Node would load, or false for a module of
 * nothing. A browser build that is an ES module is passed over for the script build the package gives a CDN
 * (its "jsdelivr" or "unpkg" field), and then for the file Node would load.
 * @param spec - What was required.
 * @param resolved - The file Node would load for it.
 */
export function _browserFile(spec: string, resolved: string): string | false {
    const pkg = _packageOf(resolved);
    if (!pkg) {
        return resolved;
    }

    let file = resolved;
    const name = pkg.json.name;
    if (spec === name || strStartsWith(spec, name + "/")) {
        const isMain = spec === name || spec === name + "/";
        let candidate: string | null;
        if (pkg.json.exports) {
            candidate = _fromExports(pkg, isMain ? "." : "." + strSubstring(spec, name.length), [ "browser", "require" ]);
        } else {
            candidate = isMain && isString(pkg.json.browser) ? _packageFile(pkg.dir, pkg.json.browser) : null;
        }

        if (candidate && _normalizePath(candidate) !== _normalizePath(resolved)) {
            if (!_isScript(candidate) && isMain) {
                const cdn = pkg.json.jsdelivr || pkg.json.unpkg;
                candidate = isString(cdn) ? _packageFile(pkg.dir, cdn) : null;
            }

            if (candidate && _isScript(candidate)) {
                file = candidate;
            }
        }
    }

    const mapped = _fromBrowserMap(pkg, file);
    if (mapped !== undefined) {
        const mappedFile = _browserMapFile(pkg, mapped);
        file = mappedFile === false || _isScript(mappedFile) ? mappedFile as string : file;
    }

    return file;
}
