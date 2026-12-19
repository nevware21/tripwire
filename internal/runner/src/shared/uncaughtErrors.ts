/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { arrForEach, isNullOrUndefined, isString, strReplace } from "@nevware21/ts-utils";
import { failureFrames, thrownMessage } from "./failureStack";

/** As much of a test runner as is told of an uncaught error (core's ITestRunner). */
interface IUncaughtTarget {
    uncaughtError(error: any): boolean;
}

/** For one run in a page or a worker: see {@link watchUncaught}. */
export interface IUncaughtWatch {
    /** Gives the run's test runner each error so far, and each one from now on. */
    attach(runner: IUncaughtTarget): void;

    /** Once the run is over: an error from now on is the browser's to show, and no part of the result. */
    finish(): void;
}

/**
 * What an error event holds: the error itself, or when it has none -- the browser's own (a ResizeObserver's),
 * one of another site's script, `throw undefined` -- an error of its text, naming where it came from.
 */
function _errorOf(message: string, source: any, line: any, column: any, error: any): any {
    let result = error;

    if (isNullOrUndefined(result)) {
        const text = strReplace(message, /^Uncaught /, "");
        result = new Error(text);
        // The stack would be of this function, which says nothing of where it failed
        result.stack = "Error: " + text + (source ? "\n    at " + source + ":" + line + ":" + column : "");
    }

    return result;
}

/**
 * For one run in a page or a worker: hands the errors nothing catches -- one that a timer's callback or an
 * event's listener throws -- to the run's test runner, which fails the test that is running, as Mocha does.
 * Without it a page only logs one, with every test passing, and a worker ends the run on it.
 *
 * It is set as the scope's `onerror`, as a test that expects such an error replaces that, and puts it back.
 * @param scope - The frame's `window`, or the worker's `self`.
 * @param report - Given each error that came while no test was running, and whether the run was over.
 */
export function watchUncaught(scope: any, report?: (error: any, isOver: boolean) => void): IUncaughtWatch {
    let pending: any[] = [];
    let target: IUncaughtTarget | null = null;
    let finished = false;

    function _onError(error: any) {
        if (finished) {
            report && report(error, true);
        } else if (!target) {
            // As the test files loaded: the runner is made once they have
            pending.push(error);
        } else if (!target.uncaughtError(error)) {
            report && report(error, false);
        }
    }

    scope.onerror = function(message: any, source: any, line: any, column: any, error: any) {
        // A test's own event -- one it dispatched, to see its listener called -- is no error that was thrown
        if (!isString(message) || (scope.event && scope.event.isTrusted === false)) {
            return undefined;
        }

        _onError(_errorOf(message, source, line, column, error));

        // Handled, so that it is not logged as well -- nor, from a worker, given to the page that started it
        return !finished;
    };

    return {
        attach: (runner) => {
            target = runner;
            const errors = pending;
            pending = [];
            arrForEach(errors, _onError);
        },
        finish: () => {
            finished = true;
        }
    };
}

/**
 * What a page, or a worker, logs for an error nothing caught while no test was running: its message as it
 * was thrown, without the mark the reporters give an error that is uncaught, which this already says, and
 * where it was thrown.
 * @param error - The error, as {@link watchUncaught} reports it.
 */
export function uncaughtLogText(error: any): string {
    return [ "An error was thrown that nothing caught, while no test was running: " + thrownMessage(error) ].concat(failureFrames(error)).join("\n");
}
