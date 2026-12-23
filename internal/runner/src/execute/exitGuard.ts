/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { red } from "@nevware21/chromacon";
import { objFreeze } from "@nevware21/ts-utils";
import { getRunningTitle, watchRunning } from "../shared/suiteNames";
import { afterTimerTick } from "../shared/timers";

/** As much of Node's `process` as is needed to know that it is about to exit. */
interface IExitingProcess {
    exitCode?: any;
    on(event: string, listener: (...args: any[]) => void): any;
    removeListener(event: string, listener: (...args: any[]) => void): any;
}

/** As much of a test runner as is told of a test that can never finish (core's ITestRunner). */
interface IGuardedRunner {
    uncaughtError(error: any): boolean;
}

/**
 * Keeps the node target's process from passing for a run that did not finish. See {@link createExitGuard}.
 */
export interface IExitGuard {
    /** Registered with the run's test runner: tells the guard which test or hook is running. */
    listener: {
        onStart(event: any, context: any): void;
        onDone(event: any, context: any): void;
    };

    /** Gives the guard the run's test runner, once there is one. */
    attach(runner: IGuardedRunner): void;

    /** Once the run is over, however it ended. */
    finish(): void;
}

/**
 * For one run of the node target: sees to it that a process that exits before its run is over does not
 * exit as one that passed, as Node's exit code is 0 until something sets it.
 *
 * Node exits once nothing is left that could still call back, whatever is waiting. A test, or a hook, that
 * waits for a promise that nothing will settle, and that has no time limit to end it, is then failed, and
 * the run goes on. Anything else that ends the process, such as a `process.exit()` of the code under test,
 * is reported, with an exit code that fails the run.
 * @param proc - The process: `process`, or a stand-in for a test.
 */
export function createExitGuard(proc: IExitingProcess): IExitGuard {
    const watch = watchRunning();
    let during = "";
    let failed = false;
    let runner: IGuardedRunner | null = null;

    // Nothing is left to wait for
    function _onBeforeExit() {
        // Once for each: one that is running still is not to be waited for again, or the process would never end
        if (runner && during && !failed) {
            failed = true;

            const error = new Error("Never finished: nothing is left that could end it, and it has no time limit");

            // The runner's own frames say nothing of the test. Frozen, so that it is not marked as one thrown and
            // not caught, as nothing threw it
            error.stack = "Error: " + error.message;
            runner.uncaughtError(objFreeze(error));

            // Node says so again, for the next test, only when it has had something to wait for since
            afterTimerTick();
        }
    }

    function _onExit() {
        // One that fails the run already is what whoever ended it meant to say
        proc.exitCode = proc.exitCode || 1;
        console.error(red("Run failed: ") + "the process ended before the run did, " +
            (during ? "during " + during : (runner ? "between two tests" : "before the tests started")) +
            ". Something may have called process.exit().");
    }

    proc.on("beforeExit", _onBeforeExit);
    proc.on("exit", _onExit);

    return {
        listener: {
            onStart: (_event: any, context: any) => {
                const ctx = context && context.v;
                if (ctx && (ctx.test || ctx.hook)) {
                    watch.start(ctx);
                    during = getRunningTitle(ctx);
                    failed = false;
                }
            },
            onDone: (_event: any, context: any) => {
                const ctx = context && context.v;
                if (ctx && (ctx.test || ctx.hook)) {
                    // The end of a test's beforeEach, or afterEach, hook is not the end of the test
                    const resumed = watch.done(ctx);
                    during = resumed ? getRunningTitle(resumed) : "";
                    failed = false;
                }
            }
        },
        attach: (theRunner) => {
            runner = theRunner;
        },
        finish: () => {
            proc.removeListener("beforeExit", _onBeforeExit);
            proc.removeListener("exit", _onExit);
        }
    };
}
