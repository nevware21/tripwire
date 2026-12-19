/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as path from "path";
import { arrSome, makeGlobRegex } from "@nevware21/ts-utils";
import { _normalizePath } from "../internal/normalizePath";

/**
 * Tells whether a file matches any of `patterns`, globs relative to `cwd`.
 */
export function _createFileMatcher(patterns: string[]): (file: string, cwd: string) => boolean {
    const matchers = patterns.map((pattern) => {
        const normalized = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
        return makeGlobRegex(normalized, true, true);
    });

    return (file, cwd) => {
        const rel = matchers.length ? _normalizePath(path.relative(cwd, file)).replace(/^\.\//, "") : "";
        return arrSome(matchers, (matcher) => matcher.test(rel));
    };
}

export function _applyIgnoredFilePatterns(files: string[], cwd: string, ignorePatterns: string[]): string[] {
    if (!ignorePatterns.length) {
        return files;
    }

    const isIgnored = _createFileMatcher(ignorePatterns);

    return files.filter((file) => !isIgnored(file, cwd));
}
