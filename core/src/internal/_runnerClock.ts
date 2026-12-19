/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { getInst, TimeoutOverrideFuncs } from "@nevware21/ts-utils";

// Saved as core loads, before any test file does
const _dateNow = Date.now;

/**
 * @internal
 * @ignore
 * setTimeout and clearTimeout as they were when core loaded, which the suite runner schedules its test and
 * hook timeouts with, through ts-utils' scheduleTimeoutWith.
 *
 * The tests share the runner's globals, so one that replaces them -- a fake clock, as sinon's, or a stub it
 * does not put back -- must not take over the runner's own clock: moving a fake clock on by 10 seconds is
 * not the test taking 10 seconds, and a timeout waiting on one never ends the test.
 *
 * Tests of the runner may replace an entry for the length of a test, and put it back.
 */
export const suiteTimers: TimeoutOverrideFuncs = /* #__PURE__ */[
    /* #__PURE__ */getInst<any>("setTimeout"),
    /* #__PURE__ */getInst<any>("clearTimeout")
];

/**
 * @internal
 * @ignore
 * The time now, in milliseconds, from the Date.now there was when core loaded -- see {@link suiteTimers}.
 */
export function suiteNow(): number {
    return _dateNow.call(Date);
}
