/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { assert } from "@nevware21/tripwire";
import { IUncaughtWatch, uncaughtLogText, watchUncaught } from "../../../src/shared/uncaughtErrors";

/**
 * The errors nothing catches in a page or a worker, which fail the test that is running.
 */
describe("shared uncaught errors", () => {
    let scope: any;
    let given: any[];
    let reported: Array<{ error: any, isOver: boolean }>;
    let isRunning: boolean;
    let watch: IUncaughtWatch;

    // Calls the scope's onerror as a browser does: the message, the place and the error itself
    function thrown(error: any, message?: string): any {
        return scope.onerror(message || "Uncaught " + error, "http://localhost/test/a.test.js", 3, 9, error);
    }

    const runner = {
        uncaughtError: (error: any) => {
            given.push(error);

            return isRunning;
        }
    };

    beforeEach(() => {
        scope = {};
        given = [];
        reported = [];
        isRunning = true;
        watch = watchUncaught(scope, (error, isOver) => reported.push({ error: error, isOver: isOver }));
    });

    it("gives the runner each one, those from before there was a runner first", () => {
        const early = new Error("as the files loaded");
        const late = new Error("in a test");

        assert.isTrue(thrown(early), "handled, so that the browser does not log it too");
        assert.deepEqual(given, []);

        watch.attach(runner);
        assert.isTrue(thrown(late));

        assert.equal(given.length, 2);
        assert.equal(given[0], early);
        assert.equal(given[1], late);
        assert.deepEqual(reported, [], "a test's failure is in the results");
    });

    it("reports one that came while no test was running, and one from after the run", () => {
        isRunning = false;
        watch.attach(runner);

        assert.isTrue(thrown("between tests"));
        watch.finish();
        assert.isFalse(thrown("after the run"), "left for the browser to show");

        assert.deepEqual(given, [ "between tests" ]);
        assert.deepEqual(reported, [ { error: "between tests", isOver: false }, { error: "after the run", isOver: true } ]);
    });

    it("makes an error of the event's text, with its place, when the event has none", () => {
        watch.attach(runner);

        thrown(undefined, "Uncaught undefined");
        thrown(null, "ResizeObserver loop limit exceeded");
        scope.onerror("Script error.", "", 0, 0, undefined);

        assert.deepEqual(given.map((error) => error.message), [ "undefined", "ResizeObserver loop limit exceeded", "Script error." ]);
        assert.equal(given[0].stack, "Error: undefined\n    at http://localhost/test/a.test.js:3:9");
        assert.equal(given[2].stack, "Error: Script error.", "a script of another site has no place to give");
    });

    it("passes on whatever was thrown as it is", () => {
        watch.attach(runner);

        thrown(0);
        thrown("");

        assert.deepEqual(given, [ 0, "" ]);
    });

    it("leaves an event a test dispatched itself alone", () => {
        watch.attach(runner);

        assert.isUndefined(scope.onerror({ type: "error" }));
        scope.event = { isTrusted: false };
        assert.isUndefined(thrown(new Error("made by the test")));
        scope.event = { isTrusted: true };
        assert.isTrue(thrown(new Error("real")));

        assert.deepEqual(given.map((error) => error.message), [ "real" ]);
    });

    it("needs nobody to report to", () => {
        const quiet = watchUncaught(scope);
        isRunning = false;
        quiet.attach(runner);

        assert.isTrue(thrown("between tests"));
        quiet.finish();
        assert.isFalse(thrown("after the run"));
        assert.deepEqual(given, [ "between tests" ]);
    });

    describe("uncaughtLogText", () => {
        it("says what was thrown and where, without marking it as uncaught as well", () => {
            const error: any = new Error("left by a timer");
            error.stack = "Error: left by a timer\n    at tick (http://localhost/test/a.test.js:3:9)";
            error.uncaught = true;

            assert.equal(uncaughtLogText(error), "An error was thrown that nothing caught, while no test was running: left by a timer\n    at tick (http://localhost/test/a.test.js:3:9)");
            assert.equal(uncaughtLogText("only text"), "An error was thrown that nothing caught, while no test was running: only text");
        });
    });
});
