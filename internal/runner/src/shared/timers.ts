/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { createPromise, IPromise } from "@nevware21/ts-async";
import { scheduleTimeoutWith, TimeoutOverrideFuncs } from "@nevware21/ts-utils";

/**
 * setTimeout and clearTimeout as they were when the runner loaded, which every timer of the runner's
 * own is scheduled with, through ts-utils' scheduleTimeoutWith.
 *
 * The tests share the runner's globals -- on node, and in the browser target's page and frame -- and
 * a test that replaces them (fake timers, or a stub it does not put back) must not take over the
 * runner's own scheduling: a debounce that never fires, a send that is never given up on. A sandbox
 * of the tests' globals is planned; until then, these.
 *
 * Tests of the runner may replace an entry for the length of a test, and put it back.
 */
export const runnerTimers: TimeoutOverrideFuncs = [ setTimeout as any, clearTimeout as any ];

const _dateNow = Date.now;

/**
 * The time, by the clock as it was when the runner loaded: a test that replaces `Date`, as fake timers do,
 * changes neither how long a run says it took nor what the runner waits for.
 */
export function runnerNow(): number {
    return _dateNow();
}

/**
 * Settles once a timer of the runner's has fired: after every microtask queued before it, and the code
 * those run -- an async describe's, past an `await` -- and after Node has reported the promise rejections
 * they left, which it does before a timer fires.
 */
export function afterTimerTick(): IPromise<void> {
    return createPromise<void>(function(resolve) {
        scheduleTimeoutWith(runnerTimers, resolve, 0);
    });
}
