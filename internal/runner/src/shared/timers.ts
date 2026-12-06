/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { TimeoutOverrideFuncs } from "@nevware21/ts-utils";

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
