/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as path from "path";
import * as vm from "vm";
import { arrForEach, asString, strSubstring } from "@nevware21/ts-utils";
import { _MODULE_PARAMS } from "./moduleAssets";
import { _arrowPlace, _servedPlace, _syntaxArrow, IServedModule } from "./stackPositions";

// What a page says when a script of its tests did not run, and so registered none of the modules it holds:
// that one is not there, and in a worker, that the script could not be loaded
const _rNotRun = /Cannot find module|Failed to load \d+ (?:worker )?module script/;

/**
 * A syntax error in a module's compiled text.
 */
export interface IModuleSyntaxError {
    /** The line in that text, from 1, or 0 when V8 did not say. */
    line: number;

    /** The column, from 1, or 0 when V8 did not say. */
    column: number;

    /** The text of that line. */
    code: string;

    /** What V8 says of it, as the error's own first line: `SyntaxError: Unexpected token ';'`. */
    message: string;
}

/**
 * The syntax error in a module's compiled text, as a page runs it -- inside the function each module is wrapped
 * in -- or `null` when it has none. V8 parses it, as Chrome does, without running it.
 * @param code - The compiled text.
 */
export function _findSyntaxError(code: string): IModuleSyntaxError | null {
    try {
        // eslint-disable-next-line no-new
        new vm.Script("(function (" + _MODULE_PARAMS + ") {\n" + code + "\n})", { filename: "module" });
    } catch (e: any) {
        if (e && e.name === "SyntaxError") {
            const arrow = _arrowPlace(asString(e.stack));

            return {
                // Less the line the function starts on
                line: arrow && arrow.place.line > 1 ? arrow.place.line - 1 : 0,
                column: arrow && arrow.place.line > 1 ? arrow.place.column : 0,
                code: arrow && arrow.place.code !== null ? arrow.place.code : "",
                message: "SyntaxError: " + e.message
            };
        }
    }

    return null;
}

/**
 * Says what the compiler could not compile a file for, as the node target says it, or `null` when that is
 * something other than a syntax error with its place.
 * @param error - What the compiler threw.
 * @param moduleId - The file it was to compile.
 */
export function _compileSyntaxError(error: any, moduleId: string): string | null {
    const stack = error && error.name === "SyntaxError" ? asString(error.stack) : "";
    const arrow = _arrowPlace(stack);

    return arrow ? "Failed to load '" + path.resolve(moduleId) + "'\n" + _syntaxArrow(arrow.place) + strSubstring(stack, arrow.length) : null;
}

/**
 * Says what a page could not run, when what it reports is that a script of its tests did not. A script that
 * has a syntax error registers none of the modules it holds, so the page has only that one of them is not
 * there, or in a worker, the message of the error with no place: V8 parses the modules the page was served, as
 * Chrome did, to find the error and its place in the file. It is said as the node target says it.
 * @param error - What the page reported.
 * @param modules - The modules it was served.
 * @param getMap - Gives a module's source map: `null` for one that is served as it was written, and `undefined`
 * when there should be one, but is not.
 * @returns What to report in place of the page's error, or `null` when that says something else, or no module
 * has a syntax error.
 */
export function _servedSyntaxError(error: string, modules: IServedModule[], getMap: (served: IServedModule) => any): string | null {
    if (!_rNotRun.test(error)) {
        return null;
    }

    const seen: { [moduleId: string]: boolean } = {};
    let found: string | null = null;
    arrForEach(modules, (served) => {
        if (!seen[served.moduleId]) {
            seen[served.moduleId] = true;

            const syntax = _findSyntaxError(served.code);
            if (syntax) {
                const file = path.resolve(served.moduleId);
                const place = syntax.line ? _syntaxArrow({ file: file, line: syntax.line, column: syntax.column, code: syntax.code }, (_file, line, column) => {
                    return _servedPlace(served, line, column, getMap);
                }) : file;

                found = "Failed to load '" + file + "'\n" + place + "\n\n" + syntax.message;

                return -1;
            }
        }
    });

    return found;
}
