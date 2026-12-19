/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { arrSome } from "@nevware21/ts-utils";

export function _containsTypeScript(files: string[]): boolean {
    return arrSome(files, (file) => /\.tsx?$/i.test(file));
}
