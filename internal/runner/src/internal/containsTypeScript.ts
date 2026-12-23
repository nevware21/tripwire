/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { arrSome } from "@nevware21/ts-utils";

/**
 * Whether a file is TypeScript, and so one that `--type-check` is to have checked, whoever compiles it.
 */
export function _isTypeScriptFile(file: string): boolean {
    return /\.(?:tsx?|[cm]ts)$/i.test(file);
}

/**
 * Whether any of the files is one the runner compiles. A `.mts` or `.cts` file is not: Node itself loads
 * those, leaving out their types.
 */
export function _containsTypeScript(files: string[]): boolean {
    return arrSome(files, (file) => /\.tsx?$/i.test(file));
}
