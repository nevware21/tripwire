/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as path from "path";
import { arrForEach } from "@nevware21/ts-utils";
import { _userError } from "../internal/userError";

export function _preloadModules(modules: string[], cwd: string) {
    arrForEach(modules, (mod) => {
        const file = _resolvePreload(mod, cwd);

        try {
            // eslint-disable-next-line security/detect-non-literal-require, @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
            require(file);
        } catch (e: any) {
            // Found, and threw as it loaded: its own error, and loaded only the once, as trying it again
            // as a path would run its top-level code a second time, or report the path as not found.
            // The stack is already the preloaded module's own; the CLI frames that required it add
            // nothing the user can act on.
            throw _userError("Failed to preload '" + mod + "'\n" + _stackOf(e), undefined, [ file ]);
        }
    });
}

/**
 * The file a `--require` or `--file` value names: resolved as a module from the working directory
 * first, then as a path relative to it.
 */
function _resolvePreload(mod: string, cwd: string): string {
    try {
        return require.resolve(mod, {
            paths: [cwd]
        });
    } catch (e: any) {
        try {
            return require.resolve(path.resolve(cwd, mod));
        } catch (fallbackError: any) {
            throw _userError("Failed to preload '" + mod + "'\n" + _stackOf(fallbackError || e), [
                "--require/--file values are resolved as a module first, then as a path relative to " + cwd.replace(/\\/g, "/") + "."
            ], []);
        }
    }
}

function _stackOf(error: any): string {
    return (error && error.stack) || String(error);
}
