/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { red } from "@nevware21/chromacon";
import { arrForEach } from "@nevware21/ts-utils";
import { failureFrames } from "../shared/failureStack";
import { _describeReason } from "./rejectionTracker";
import { mapNodeError } from "./stackPositions";

interface IProcessEvents {
    on(event: string, listener: (...args: any[]) => void): any;
    removeListener(event: string, listener: (...args: any[]) => void): any;
}

/** As much of a test runner as is told of an uncaught error (core's ITestRunner). */
interface IUncaughtTarget {
    uncaughtError(error: any): boolean;
}

/**
 * Keeps the node target's run going through errors nothing catches. See {@link createUncaughtTracker}.
 */
export interface IUncaughtTracker {
    /** Gives the run's test runner each error so far, and each one from now on. */
    attach(runner: IUncaughtTarget): void;

    /**
     * Once the run is over. An error from now on is no part of the run's result: a watch, which goes on,
     * prints it, and otherwise Node ends the process with it, as it would have without a run.
     * @param keepListening - Whether the process goes on running tests.
     */
    finish(keepListening?: boolean): void;

    /** Stops listening, as the next run's tracker has it do. Safe to call more than once. */
    stop(): void;
}

// The last run's tracker, which listens on in a watch until the next run's replaces it
let _lastTracker: IUncaughtTracker | null = null;

/**
 * For one run of the node target: listens for the errors nothing catches -- one that a timer's callback or
 * an event's listener throws -- so that one fails the test that is running, as in Mocha, rather than ending
 * the CLI, and with it every test still to run, with Node's own stack and no summary.
 * Making a tracker stops the one made before it.
 * @param proc - The process to listen on: `process`, or a stand-in for a test.
 * @param onLate - Given each error that is no part of a run's result.
 */
export function createUncaughtTracker(proc: IProcessEvents, onLate: (error: any) => void): IUncaughtTracker {
    if (_lastTracker) {
        _lastTracker.stop();
    }

    let pending: any[] = [];
    let target: IUncaughtTarget | null = null;
    let finished = false;
    let listening = true;

    function _onUncaught(error: any) {
        if (finished) {
            onLate(error);
        } else if (target) {
            target.uncaughtError(error);
        } else {
            // As the test files loaded: the runner is made once they have
            pending.push(error);
        }
    }

    function _takePending(callback: (error: any) => void) {
        const errors = pending;
        pending = [];
        arrForEach(errors, callback);
    }

    function stop() {
        if (listening) {
            listening = false;
            proc.removeListener("uncaughtException", _onUncaught);
        }
    }

    proc.on("uncaughtException", _onUncaught);

    const tracker: IUncaughtTracker = {
        attach: (runner) => {
            target = runner;
            _takePending((error) => {
                runner.uncaughtError(error);
            });
        },
        finish: (keepListening) => {
            finished = true;
            // Only a run that made no runner has any: one whose test files failed to load
            _takePending(onLate);
            if (!keepListening) {
                stop();
            }
        },
        stop: stop
    };

    _lastTracker = tracker;

    return tracker;
}

/**
 * Prints an error nothing caught that belongs to no run: an uncaught tracker's `onLate`.
 * @param error - What was thrown.
 */
export function _reportLateError(error: any): void {
    mapNodeError(error);
    console.error(red("An error was thrown that nothing caught, outside a run: ") + _describeReason(error));
    arrForEach(failureFrames(error), (line) => {
        console.error(line);
    });
}
