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
import { objIsFrozen } from "@nevware21/ts-utils";
import { createExitGuard } from "../../../src/execute/exitGuard";
import { runnerTimers } from "../../../src/shared/timers";

/**
 * A process that exits before its run is over, whose exit code is 0 until something sets it: with a test that
 * nothing can end any more, or by a process.exit() of the code under test. The process is stood in for here;
 * processExit.test.ts has real ones.
 */
describe("execute exit guard", () => {
    const orgError = console.error;
    let proc: any;
    let printed: string[];
    let given: any[];
    const runner = {
        uncaughtError: (error: any) => {
            given.push(error);

            return true;
        }
    };

    // As core gives a listener its context
    function ctx(value: any): any {
        return { v: value };
    }

    const suite = { description: "one", parent: { description: "root" } };
    const test = ctx({ suite: suite, test: { description: "waits" } });
    const testHook = ctx({ suite: suite, test: { description: "waits" }, hook: { type: "beforeEach" } });
    const suiteHook = ctx({ suite: suite, hook: { type: "before", name: "sets up" } });

    beforeEach(() => {
        proc = new EventEmitter();
        printed = [];
        given = [];
        console.error = (...args: any[]) => {
            printed.push(replaceAnsi(args.join(" "), ""));
        };
    });

    afterEach(() => {
        console.error = orgError;
    });

    it("fails the test, or the hook, that is running once nothing is left to wait for", () => {
        const guard = createExitGuard(proc);
        guard.attach(runner);

        guard.listener.onStart({}, test);
        proc.emit("beforeExit", 0);
        assert.equal(given.length, 1);
        assert.equal(given[0].message, "Never finished: nothing is left that could end it, and it has no time limit");
        assert.equal(given[0].stack, "Error: " + given[0].message, "with none of the runner's frames");
        assert.isTrue(objIsFrozen(given[0]), "so that it is not marked as one thrown and not caught");

        guard.listener.onDone({}, test);
        proc.emit("beforeExit", 0);
        assert.equal(given.length, 1, "nothing is running");

        guard.listener.onStart({}, suiteHook);
        proc.emit("beforeExit", 0);
        assert.equal(given.length, 2);
    });

    it("has Node wait for something once it has failed one, so that it is told of the next, and fails each once", () => {
        const orgSetTimeout = runnerTimers[0];
        let timers = 0;
        runnerTimers[0] = ((...args: any[]) => {
            timers++;

            return (orgSetTimeout as any)(...args);
        }) as any;

        try {
            const guard = createExitGuard(proc);
            guard.attach(runner);
            proc.emit("beforeExit", 0);
            assert.equal(timers, 0, "nothing is running, so the process may end");

            guard.listener.onStart({}, test);
            proc.emit("beforeExit", 0);
            assert.equal(timers, 1);

            proc.emit("beforeExit", 0);
            assert.equal(timers, 1, "it did not end, so the process may");
            assert.equal(given.length, 1);

            guard.listener.onDone({}, test);
            guard.listener.onStart({}, test);
            proc.emit("beforeExit", 0);
            assert.equal(timers, 2);
            assert.equal(given.length, 2);
        } finally {
            runnerTimers[0] = orgSetTimeout;
        }
    });

    it("goes on watching a test as one of its hooks ends", () => {
        const guard = createExitGuard(proc);
        guard.attach(runner);

        guard.listener.onStart({}, test);
        guard.listener.onStart({}, testHook);
        guard.listener.onDone({}, testHook);
        proc.emit("beforeExit", 0);

        assert.equal(given.length, 1);
    });

    it("fails a process that exits before the run is over, saying what was running", () => {
        const guard = createExitGuard(proc);
        const failed = (during: string) => "Run failed: the process ended before the run did, " + during + ". Something may have called process.exit().";

        proc.emit("exit", 0);
        assert.equal(proc.exitCode, 1);

        guard.attach(runner);
        proc.emit("exit", 0);
        guard.listener.onStart({}, test);
        proc.emit("exit", 0);
        guard.listener.onDone({}, test);
        guard.listener.onStart({}, suiteHook);
        proc.emit("exit", 0);

        // Of the whole run rather than a test, with no context of either
        guard.listener.onDone({}, suiteHook);
        guard.listener.onStart({}, ctx({}));
        guard.listener.onStart({}, null);
        guard.listener.onDone({}, null);
        proc.emit("exit", 0);

        assert.deepEqual(printed, [
            failed("before the tests started"),
            failed("between two tests"),
            failed("during one > waits"),
            failed("during the hook \"sets up\" of one"),
            failed("between two tests")
        ]);
        assert.deepEqual(given, []);
    });

    it("keeps an exit code that fails the run already", () => {
        createExitGuard(proc);
        proc.exitCode = 3;
        proc.emit("exit", 3);

        assert.equal(proc.exitCode, 3);
    });

    it("says nothing once the run is over", () => {
        const guard = createExitGuard(proc);
        guard.attach(runner);
        guard.listener.onStart({}, test);
        guard.finish();
        proc.emit("beforeExit", 0);
        proc.emit("exit", 0);

        assert.isUndefined(proc.exitCode);
        assert.deepEqual(printed, []);
        assert.deepEqual(given, []);
        assert.equal(proc.listenerCount("beforeExit") + proc.listenerCount("exit"), 0);
    });
});
