/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { arrIndexOf, arrSome } from "@nevware21/ts-utils";

/**
 * The reporters whose output is a document, or a stream, for something else to read.
 */
const _DOCUMENT_REPORTERS = [ "tap", "xunit", "json", "json-stream", "doc", "markdown" ];

let _toStderr = false;

/**
 * Says where a run's own lines go (see {@link _logLine}), from the reporters it was asked for.
 * @param reporters - Their names, or modules.
 */
export function _setRunLog(reporters: string[] | undefined): void {
    _toStderr = arrSome(reporters || [], (name) => arrIndexOf(_DOCUMENT_REPORTERS, name) !== -1);
}

/**
 * What a process the CLI starts is to have for its stdout, as one of the CLI's own lines would: its
 * number, as Node takes in `stdio`.
 */
export function _logStream(): number {
    return _toStderr ? 2 : 1;
}

/**
 * Prints one of the CLI's own lines -- the files it matched, how long it took, its summary -- rather than a
 * reporter's or a test's. They go to stdout, or to stderr when a reporter writes a document there: mixed in
 * with one, they left `--reporter xunit > results.xml` with a file that is not XML.
 */
export function _logLine(...args: any[]): void {
    if (_toStderr) {
        console.error(...args);
    } else {
        console.log(...args);
    }
}
