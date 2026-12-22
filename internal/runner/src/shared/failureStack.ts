/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { arrForEach, arrSlice, asString, isString, strEndsWith, strIndexOf, strLastIndexOf, strSplit, strSubstring } from "@nevware21/ts-utils";

/** How many lines of a failure's stack are printed beneath its message. */
const MAX_FRAMES = 5;

// A frame as V8 writes one
const _rV8Frame = /^\s*at\s/;

// A frame as Firefox and Safari write one ("name@url:line:column"), or the url:line:column any frame ends with
const _rAnyFrame = /@|:\d+:\d+\)?\s*$/;

/** Separates an assertion failure's own wording from the description of what was running. */
const _DETAILS_SEPARATOR = " ::: ";

/**
 * How many of a stack's lines are its header -- the error's name and message, which may be of several
 * lines, and have lines that look like frames -- rather than frames.
 */
function _headerLines(stack: string, lines: string[], message: string): number {
    let count = -1;

    // A failure's stack may have its message as it was first worded, without the details added since
    const detailsPos = strLastIndexOf(message, _DETAILS_SEPARATOR);
    arrForEach([ message, detailsPos > 0 ? strSubstring(message, 0, detailsPos) : "" ], (text) => {
        const pos = text ? strIndexOf(stack, text) : -1;
        if (pos !== -1) {
            // Nothing but the error's name may come before it ("TypeError: ")
            const name = strSubstring(stack, 0, pos);
            if (!name || (strIndexOf(name, "\n") === -1 && strEndsWith(name, ": "))) {
                count = strSplit(text, "\n").length;

                return -1;
            }
        }
    });

    if (count === -1) {
        let firstV8 = -1;
        let hasFrame = false;
        arrForEach(lines, (line, idx) => {
            if (_rV8Frame.test(line)) {
                firstV8 = idx;

                return -1;
            }

            hasFrame = hasFrame || _rAnyFrame.test(line);
        });

        // Firefox and Safari give a stack no header: one with none of V8's frames is all frames, or has none
        count = firstV8 !== -1 ? firstV8 : (hasFrame ? 0 : lines.length);
    }

    return count;
}

/**
 * The lines of a stack that are its header, and those that are its frames.
 * @param stack - The stack.
 * @param message - The message of the error it is of, by which the two are told apart.
 */
export function splitStack(stack: string, message: string): { header: string[], frames: string[] } {
    const lines = strSplit(stack, "\n");
    const start = _headerLines(stack, lines, message);

    return { header: arrSlice(lines, 0, start), frames: arrSlice(lines, start) };
}

/**
 * The first lines of an error's stack that follow its message, which is told apart by its own text: so
 * that one of many lines neither repeats nor pushes out the frames that say where it failed.
 * @param error - The error.
 * @param maxFrames - How many lines to give back at most. Default: 5.
 */
export function failureFrames(error: any, maxFrames?: number): string[] {
    const stack = error && error.stack;
    if (!stack || !isString(stack)) {
        return [];
    }

    return arrSlice(splitStack(stack, error.message ? asString(error.message) : "").frames, 0, maxFrames || MAX_FRAMES);
}

/**
 * The message of an error, as it was thrown: its own message, or the value itself when that has none.
 * @param error - The error.
 */
export function thrownMessage(error: any): string {
    return error.message || asString(error);
}

/**
 * The message of a failure, as the reporters print it: marked when the test did not throw it itself, as one
 * thrown by a timer's callback, whose stack then names no line of the test.
 * @param error - The error.
 */
export function failureMessage(error: any): string {
    return (error.uncaught ? "Uncaught error: " : "") + thrownMessage(error);
}

/**
 * The lines to print beneath a failed test, or hook: its message, and where it failed.
 * @param error - The error it failed with, if any.
 */
export function failureLines(error: any): string[] {
    return error ? strSplit(failureMessage(error), "\n").concat(failureFrames(error)) : [];
}
