/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { createRequire } from "module";

const _nodeModule = createRequire(__filename)("module");

/**
 * What {@link trackLoadedFiles} gives.
 */
export interface ILoadedFiles {
    /**
     * Each module Node has found, in the order it did: the path of a file, or the name of one of its own.
     * One that a file requires more than once can be there as often.
     */
    files: string[];

    /**
     * Stops noting them.
     */
    stop(): void;
}

/**
 * Notes each module Node finds for a `require`, until it is stopped. Node's require cache has only those
 * that loaded: one that throws as it loads is dropped from it, with every module that was loading it.
 *
 * It is where each is found that is watched, rather than where it is loaded, so that the stack of an error
 * a file throws has no more frames than it would have had.
 */
export function trackLoadedFiles(): ILoadedFiles {
    const orgResolve = _nodeModule._resolveFilename;
    const files: string[] = [];
    let stopped = false;

    function _resolveFilename(this: any): string {
        // eslint-disable-next-line prefer-rest-params
        const fileName = orgResolve.apply(this, arguments);
        if (!stopped) {
            files.push(fileName);
        }

        return fileName;
    }

    _nodeModule._resolveFilename = _resolveFilename;

    return {
        files: files,
        stop: () => {
            stopped = true;
            // Left when something a test loaded has put its own over this one
            if (_nodeModule._resolveFilename === _resolveFilename) {
                _nodeModule._resolveFilename = orgResolve;
            }
        }
    };
}
