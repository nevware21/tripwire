/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { getInst, isFunction, objDefineProp, scheduleTimeoutWith } from "@nevware21/ts-utils";
import { getRunningTitle, watchRunning } from "./suiteNames";
import { runnerNow, runnerTimers } from "./timers";

/**
 * What a Puppeteer run's page tells the CLI while its tests run, so that a page that can no longer end the
 * run is told from one that is busy. The CLI adds a function of this name to the page and its frames (see
 * execute/pageWatch.ts), and a call of it leaves the page at once, even when the code calling it never
 * gives the thread back -- as tests that do not wait, run one after another, do not.
 */
export const SIGNAL_NAME = "__tripwireSignal__";

/** The function by which the CLI asks a page, or a worker, that stopped signalling which test it is in. */
export const RUNNING_NAME = "__tripwireRunning__";

/** The thread that runs the tests is getting on with it. */
export const SIGNAL_ALIVE = "alive";

/** The page is being left, by a reload or for another one: what follows is the title of the test running. */
export const SIGNAL_LEFT = "left:";

/** How often a page signals that it is alive, in milliseconds. */
const _SIGNAL_INTERVAL = 1000;

/**
 * Sends the CLI a signal.
 * @returns Whether there was a CLI to send it to.
 */
export function signalCli(signal: string): boolean {
    const send = getInst<any>(SIGNAL_NAME);
    if (isFunction(send)) {
        send(signal);

        return true;
    }

    return false;
}

/**
 * Calls `signal` now and each second from now on, for as long as the thread is free to: a page that waits
 * for a slow test is alive, and one stuck in a loop is not.
 * @returns A function that ends it.
 */
export function repeatSignal(signal: () => void): () => void {
    let stopped = false;

    function _next() {
        if (!stopped) {
            signal();

            // Never what keeps a process going, where there is one
            scheduleTimeoutWith(runnerTimers, _next, _SIGNAL_INTERVAL).unref();
        }
    }

    _next();

    return () => {
        stopped = true;
    };
}

/** For one run in a page or a worker: see {@link trackProgress}. */
export interface IProgress {
    /** Registered with the run's test runner. */
    listener: {
        onStart(event: any, context: any): void;
        onDone(event: any, context: any): void;
    };

    /** The title of the test, or the hook, that is running, or "". */
    running(): string;
}

/**
 * Calls `signal` as tests start, at most once a second -- tests that do not wait leave a timer no chance to
 * -- and keeps which one is running, for the CLI to ask for when the page stops signalling.
 * @param scope - The frame's `window`, or the worker's `self`.
 */
export function trackProgress(scope: any, signal: () => void): IProgress {
    const watch = watchRunning();
    let current: any = null;
    let lastSignal = runnerNow();

    function running(): string {
        return current ? getRunningTitle(current) : "";
    }

    objDefineProp(scope, RUNNING_NAME, {
        value: running,
        configurable: true,
        writable: true,
        enumerable: false
    });

    return {
        listener: {
            onStart: (_event: any, context: any) => {
                const ctx = context && context.v;
                if (ctx && (ctx.test || ctx.hook)) {
                    watch.start(ctx);
                    current = ctx;

                    const now = runnerNow();
                    if (now - lastSignal >= _SIGNAL_INTERVAL) {
                        lastSignal = now;
                        signal();
                    }
                }
            },
            onDone: (_event: any, context: any) => {
                const ctx = context && context.v;
                if (ctx && (ctx.test || ctx.hook)) {
                    // The end of a test's beforeEach, or afterEach, hook is not the end of the test
                    current = watch.done(ctx);
                }
            }
        },
        running: running
    };
}
