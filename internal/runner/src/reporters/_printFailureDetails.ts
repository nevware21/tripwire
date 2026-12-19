/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { bold, gray, red } from "@nevware21/chromacon";
import { arrForEach } from "@nevware21/ts-utils";
import { failureLines } from "../shared/failureStack";
import { IReporterTestRecord } from "./_reporterRecord";

/**
 * Prints what a test failed with, beneath its title: the message and where it failed.
 * @internal
 */
export function _printFailureLines(console: { error(msg: string): void }, error: any): void {
    arrForEach(failureLines(error), (line) => {
        console.error("     " + gray(line));
    });
}

/**
 * Prints a numbered "Failures:" block (title, message, abbreviated stack) for every failed/
 * aborted test record -- the same failure-detail format {@link createConsoleReporter} prints
 * inline, factored out so every other reporter that also ends with a failure list (dot, min,
 * list, ...) renders it identically.
 * @internal
 */
export function _printFailureDetails(
    console: { log(msg: string): void; error(msg: string): void },
    failures: IReporterTestRecord[]
): void {
    if (!failures.length) {
        return;
    }

    console.log(red(bold("  Failures:")));
    console.log("");

    for (var i = 0; i < failures.length; i++) {
        var failure = failures[i];
        console.error("  " + red((i + 1) + ") " + failure.fullTitle));
        _printFailureLines(console, failure.error);
        console.log("");
    }
}
