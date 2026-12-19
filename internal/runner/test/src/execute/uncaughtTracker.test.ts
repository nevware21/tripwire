/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { EventEmitter } from "events";
import { replaceAnsi } from "@nevware21/chromacon";
import { assert } from "@nevware21/tripwire";
import { _reportLateError, createUncaughtTracker } from "../../../src/execute/uncaughtTracker";

const EVENT = "uncaughtException";

/**
 * The errors nothing catches on the node target: each fails the test that is running, where Node would end
 * the process.
 */
describe("execute uncaught tracker", () => {
    let proc: EventEmitter;
    let late: any[];
    let given: any[];
    const runner = {
        uncaughtError: (error: any) => {
            given.push(error);

            return true;
        }
    };

    beforeEach(() => {
        proc = new EventEmitter();
        late = [];
        given = [];
    });

    it("gives the runner each error, those from before there was a runner first", () => {
        const tracker = createUncaughtTracker(proc, (error) => late.push(error));

        proc.emit(EVENT, "as the files loaded");
        assert.deepEqual(given, []);
        tracker.attach(runner);
        proc.emit(EVENT, "in a test");

        assert.deepEqual(given, [ "as the files loaded", "in a test" ]);
        assert.deepEqual(late, []);
        tracker.stop();
    });

    it("leaves an error from after the run to Node, unless the process goes on running tests", () => {
        const once = createUncaughtTracker(proc, (error) => late.push(error));
        once.attach(runner);
        once.finish();
        assert.equal(proc.listenerCount(EVENT), 0);

        const watching = createUncaughtTracker(proc, (error) => late.push(error));
        watching.attach(runner);
        watching.finish(true);
        proc.emit(EVENT, "between two runs of a watch");

        assert.deepEqual(late, [ "between two runs of a watch" ]);
        assert.deepEqual(given, []);
        watching.stop();
    });

    it("reports the errors of a run that never had a runner", () => {
        const tracker = createUncaughtTracker(proc, (error) => late.push(error));

        proc.emit(EVENT, "before a file failed to load");
        tracker.finish();

        assert.deepEqual(late, [ "before a file failed to load" ]);
    });

    it("stops listening once, and when the next run's tracker is made", () => {
        const first = createUncaughtTracker(proc, (error) => late.push(error));
        first.finish(true);
        const second = createUncaughtTracker(proc, (error) => late.push(error));
        assert.equal(proc.listenerCount(EVENT), 1);

        second.stop();
        second.stop();
        assert.equal(proc.listenerCount(EVENT), 0);
    });

    it("prints an error outside a run with its first frames", () => {
        const lines: string[] = [];
        const orgError = console.error;
        console.error = (...args: any[]) => {
            lines.push(replaceAnsi(args.join(" "), ""));
        };

        try {
            const error = new Error("left behind");
            error.stack = "Error: left behind\n    at tick (/proj/a.js:1:2)";
            _reportLateError(error);
            _reportLateError("only text");
        } finally {
            console.error = orgError;
        }

        assert.deepEqual(lines, [
            "An error was thrown that nothing caught, outside a run: Error: left behind",
            "    at tick (/proj/a.js:1:2)",
            "An error was thrown that nothing caught, outside a run: only text"
        ]);
    });
});
