/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as os from "os";
import * as path from "path";
import { strStartsWith } from "@nevware21/ts-utils";

/**
 * Whether the temp folder is the machine's rather than this user's: a Windows service's, under
 * %SystemRoot%, where any user could have made a folder first -- so cacheStore.ts keeps no cache there
 * (its _tempCacheDir), and a test of the cache under the temp folder has nothing to check.
 */
export function tempIsTheMachines(): boolean {
    const systemRoot = process.platform === "win32" ? (process.env.SystemRoot || process.env.windir) : "";
    const fromRoot = systemRoot ? path.relative(path.resolve(systemRoot), path.resolve(os.tmpdir())) : "..";

    return !path.isAbsolute(fromRoot) && fromRoot !== ".." && !strStartsWith(fromRoot, ".." + path.sep);
}
