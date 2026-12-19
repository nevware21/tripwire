/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { EventEmitter } from "events";
import { replaceAnsi } from "@nevware21/chromacon";
import {
    afterEach as selfAfterEach, assert, beforeEach as selfBeforeEach, createSuite, createTestRunner, describe as selfDescribe, it as selfIt, useSuite
} from "@nevware21/tripwire";
import { strRepeat } from "@nevware21/ts-utils";
import {
    _describeReason, _hasUnhandledRejectionsMode, _reportLateRejection, _reportUnhandledRejections, createRejectionTracker, IRejectionTracker
} from "../../../src/execute/rejectionTracker";

describe("rejectionTracker", () => {
    // A stand-in for the process: the run's own process must not hear these
    let proc: EventEmitter;

    function event(test: string | null, suites: string[], hookName?: string): any {
        let suite: any = null;
        suites.forEach((description) => {
            suite = { description: description, parent: suite };
        });

        return { v: { suite: suite, test: test ? { description: test } : null, hook: hookName !== undefined ? { name: hookName } : null } };
    }

    function track(): IRejectionTracker {
        const tracker = createRejectionTracker(proc, [], "");
        assert.isNotNull(tracker, "Node was given no mode of its own");

        return tracker as IRejectionTracker;
    }

    beforeEach(() => {
        proc = new EventEmitter();
    });

    it("keeps a rejection nothing handled, named with the test that was running", async () => {
        const tracker = track();
        const never = new Error("never handled");
        const late = Promise.resolve();

        tracker.listener.onStart(2, event("rejects", [ "outer", "inner" ]));
        proc.emit("unhandledRejection", never, Promise.resolve());
        proc.emit("unhandledRejection", "handled later", late);
        tracker.listener.onDone(2, event("rejects", [ "outer", "inner" ]));
        proc.emit("rejectionHandled", late);

        const rejections = await tracker.finish();

        assert.equal(rejections.length, 1, "the one handled later is forgotten");
        assert.equal(rejections[0].reason, never);
        assert.equal(rejections[0].during, "outer > inner > rejects");
        assert.isFalse(rejections[0].after, "the test was still running");
        assert.equal(proc.listenerCount("unhandledRejection"), 1, "it listens on, once the run is over");
    });

    it("passes on a rejection after the run, and stops as the next run's tracker starts", async () => {
        const late: any[] = [];
        const tracker = createRejectionTracker(proc, [], "", (reason) => {
            late.push(reason);
        }) as IRejectionTracker;

        proc.emit("unhandledRejection", "during the run", Promise.resolve());
        const rejections = await tracker.finish();
        proc.emit("unhandledRejection", "after the run", Promise.resolve());

        assert.deepEqual(rejections.map((rejection) => rejection.reason), [ "during the run" ]);
        assert.deepEqual(late, [ "after the run" ], "not the run's, and no end of the process");

        const next = new EventEmitter();
        assert.isNotNull(createRejectionTracker(next, [], ""));
        assert.equal(proc.listenerCount("unhandledRejection"), 0, "the next run's tracker replaced it");
        assert.equal(proc.listenerCount("rejectionHandled"), 0);
        assert.equal(next.listenerCount("unhandledRejection"), 1);
    });

    it("names the test a rejection was reported after, as one a synchronous test leaves is", async () => {
        const tracker = track();

        tracker.listener.onStart(2, event("rejects synchronously", [ "suite" ]));
        tracker.listener.onDone(2, event("rejects synchronously", [ "suite" ]));
        proc.emit("unhandledRejection", "left behind", Promise.resolve());

        const rejections = await tracker.finish();

        assert.deepEqual(rejections, [ { reason: "left behind", during: "suite > rejects synchronously", after: true } ]);
    });

    it("names a hook, and the loading of the test files", async () => {
        const tracker = track();

        proc.emit("unhandledRejection", "while loading", Promise.resolve());
        tracker.listener.onStart(3, event(null, [ "suite" ], "before each"));
        proc.emit("unhandledRejection", "in a named hook", Promise.resolve());
        tracker.listener.onDone(3, event(null, [ "suite" ], "before each"));
        tracker.listener.onStart(3, event(null, [], ""));
        proc.emit("unhandledRejection", undefined, Promise.resolve());

        const rejections = await tracker.finish();

        assert.deepEqual(rejections.map((rejection) => rejection.during), [ "", "the hook \"before each\" of suite", "a hook" ]);
        assert.deepEqual(rejections.map((rejection) => rejection.after), [ false, false, false ], "nothing had run yet, then each was running");
        assert.deepEqual(rejections.map((rejection) => rejection.reason), [ "while loading", "in a named hook", undefined ]);
    });

    it("names the test again once its beforeEach, or afterEach, hook ends, as their events come inside its own", async () => {
        const tracker = track();
        const test = event("fetches", [ "outer", "api" ]);
        // As core sends them: a test's hook names the test, and the test's suite, wherever it was declared
        const hookOf = (name: string) => ({ v: { suite: test.v.suite, test: test.v.test, hook: { name: name } } });

        tracker.listener.onStart(2, test);
        tracker.listener.onStart(3, hookOf("set up"));
        tracker.listener.onDone(3, hookOf("set up"));
        proc.emit("unhandledRejection", "in its body", Promise.resolve());
        tracker.listener.onStart(3, hookOf("tear down"));
        proc.emit("unhandledRejection", "in its afterEach", Promise.resolve());
        tracker.listener.onDone(3, hookOf("tear down"));
        proc.emit("unhandledRejection", "as it ends", Promise.resolve());
        tracker.listener.onDone(2, test);
        proc.emit("unhandledRejection", "after it", Promise.resolve());
        tracker.listener.onStart(3, event(null, [ "outer" ], "clean up"));
        tracker.listener.onDone(3, event(null, [ "outer" ], "clean up"));
        proc.emit("unhandledRejection", "after an after hook", Promise.resolve());

        const rejections = await tracker.finish();

        assert.deepEqual(rejections.map((rejection) => rejection.during), [
            "outer > api > fetches", "the hook \"tear down\" of outer > api", "outer > api > fetches", "outer > api > fetches", "the hook \"clean up\" of outer"
        ]);
        assert.deepEqual(rejections.map((rejection) => rejection.after), [ false, false, false, true, true ], "an after hook names no test to go on with");
    });

    it("names the test whose body rejects, after hooks of a suite it is nested in have run, with the events core sends", async () => {
        const tracker = track();
        const suite = createSuite();
        useSuite(suite, () => {
            selfDescribe("outer", () => {
                selfBeforeEach(() => {});
                selfAfterEach(() => {});
                selfDescribe("api", () => {
                    selfIt("fetches", () => {
                        proc.emit("unhandledRejection", "in its body", Promise.resolve());
                    });
                });
            });
        });

        const runner = createTestRunner(suite);
        runner.addListener(tracker.listener);
        await runner.run();

        const rejections = await tracker.finish();

        assert.deepEqual(rejections, [ { reason: "in its body", during: "outer > api > fetches", after: false } ]);
    });

    it("leaves a mode Node was given in place", () => {
        assert.isNull(createRejectionTracker(proc, [ "--unhandled-rejections=strict" ], ""));
        assert.isNull(createRejectionTracker(proc, [], "--max-old-space-size=4096 --unhandled-rejections=warn"));
        assert.equal(proc.listenerCount("unhandledRejection"), 0);

        assert.isTrue(_hasUnhandledRejectionsMode([ "--unhandled-rejections", "throw" ], undefined));
        assert.isTrue(_hasUnhandledRejectionsMode([], " --unhandled-rejections throw"));
        assert.isTrue(_hasUnhandledRejectionsMode([ "--unhandled_rejections=strict" ], undefined), "Node takes an underscore too");
        assert.isTrue(_hasUnhandledRejectionsMode([], "--inspect --unhandled_rejections=warn"));
        assert.isFalse(_hasUnhandledRejectionsMode([ "--require", "./no--unhandled-rejections.js" ], "--require ./no--unhandled-rejections.js"), "a path that holds the name is not the option");
        assert.isFalse(_hasUnhandledRejectionsMode([ "--unhandled-rejections-extra" ], "--unhandled-rejectionsX=1"), "nor is a longer option");

        // NODE_OPTIONS read as Node reads it: its double quotes dropped, with a space inside them, an
        // escaped quote or an escaped backslash part of the one option, and a backslash outside them
        // escaping nothing
        assert.isTrue(_hasUnhandledRejectionsMode([], "\"--unhandled-rejections=warn\" "), "as Windows' set NODE_OPTIONS=\"...\" keeps it");
        assert.isTrue(_hasUnhandledRejectionsMode([], "--inspect \"--unhandled_rejections\" \"throw\""));
        assert.isTrue(_hasUnhandledRejectionsMode([], "--unhandled-rejections=\"strict\""));
        assert.isTrue(_hasUnhandledRejectionsMode([], "--un\"handled-rejections\"=warn"), "a quote can start inside a word");
        assert.isFalse(_hasUnhandledRejectionsMode([], "--title=\"a --unhandled-rejections=warn\""), "nor is text in a quoted value");
        assert.isFalse(_hasUnhandledRejectionsMode([], "--title=\"a \\\" --unhandled-rejections=warn\""), "an escaped quote does not end the value");
        assert.isTrue(_hasUnhandledRejectionsMode([], "--title=\"a\\\\\" --unhandled-rejections=warn"), "an escaped backslash does not escape its quote");
        assert.isTrue(_hasUnhandledRejectionsMode([], "--title=a\\ --unhandled-rejections=warn"), "outside quotes a backslash escapes nothing");
        assert.isTrue(_hasUnhandledRejectionsMode([], "--title=C:\\\"a b\" --unhandled-rejections=warn"), "nor a quote");
        assert.isFalse(_hasUnhandledRejectionsMode([], "--title=\"a\\"), "a backslash that ends a quoted value, which Node refuses, is kept");

        // Node reads no option after a word that is none, unless the word is the value of the option before it
        assert.isFalse(_hasUnhandledRejectionsMode([], "foo --unhandled-rejections=warn"), "Node ignores an option after a word that is none");
        assert.isFalse(_hasUnhandledRejectionsMode([], "--enable-source-maps - --unhandled-rejections=warn"), "nor after a lone -");
        assert.isFalse(_hasUnhandledRejectionsMode([], "--conditions a b --unhandled-rejections=warn"), "only one word is an option's value");
        assert.isTrue(_hasUnhandledRejectionsMode([], "--title abc --unhandled-rejections=warn"), "an option's value given after it");
        assert.isTrue(_hasUnhandledRejectionsMode([], "--unhandled-rejections=warn foo"), "a mode before such a word");
        assert.isTrue(_hasUnhandledRejectionsMode([ "--unhandled-rejections=warn" ], "foo"), "execArgv holds only Node's own options");

        assert.isFalse(_hasUnhandledRejectionsMode([ "--inspect" ], "--max-old-space-size=4096"));
        assert.isFalse(_hasUnhandledRejectionsMode([ 5 as any, null as any ], undefined), "a flag that is no string is passed over");
        assert.isFalse(_hasUnhandledRejectionsMode(undefined, undefined));
    });

    it("stops listening once, however often it is stopped", async () => {
        const tracker = track();

        tracker.stop();
        tracker.stop();
        assert.equal(proc.listenerCount("unhandledRejection"), 0);
        proc.emit("unhandledRejection", "after it stopped", Promise.resolve());
        assert.deepEqual(await tracker.finish(), [], "nothing is kept once it has stopped");
    });

    describe("the warning", () => {
        function warnings(fn: () => void): string[] {
            const lines: string[] = [];
            const orgWarn = console.warn;
            console.warn = (...args: any[]) => {
                lines.push(replaceAnsi(args.join(" "), ""));
            };

            try {
                fn();
            } finally {
                console.warn = orgWarn;
            }

            return lines;
        }

        it("names the first three, with when Node reported each, and counts the rest", () => {
            const lines = warnings(() => _reportUnhandledRejections([
                { reason: new Error("as the files loaded"), during: "", after: false },
                { reason: "in a test", during: "suite > test", after: false },
                { reason: 42, during: "suite > earlier test", after: true },
                { reason: "fourth", during: "suite > test", after: false },
                { reason: "fifth", during: "suite > test", after: false }
            ]));

            assert.deepEqual(lines, [
                "5 promise rejections were never handled -- as in Mocha, the run does not fail on them; " +
                    "NODE_OPTIONS=--unhandled-rejections=strict makes each one a failure",
                "  Error: as the files loaded  (reported before the tests started)",
                "  in a test  (reported during suite > test)",
                "  42  (reported after suite > earlier test)",
                "  and 2 more"
            ]);
        });

        it("says nothing when nothing was left, and names one as one", () => {
            assert.deepEqual(warnings(() => _reportUnhandledRejections([])), []);

            const lines = warnings(() => _reportUnhandledRejections([ { reason: "only", during: "t", after: false } ]));
            assert.equal(lines.length, 2, "no count of more");
            assert.includes(lines[0], "1 promise rejection was never handled -- ");
        });

        it("names a rejection nothing handled after the run was over", () => {
            assert.deepEqual(warnings(() => _reportLateRejection(new Error("socket hang up\n    at stack"))), [
                "A promise rejection was never handled, after the run was over: Error: socket hang up"
            ]);
        });

        it("shows a reason as its first line, with each control character below a space, or DEL, as ?, and cuts it short", () => {
            assert.equal(_describeReason(new Error("first line\nsecond line")), "Error: first line");
            assert.equal(_describeReason("windows\r\nline"), "windows");
            assert.equal(_describeReason("\u001b[31mred\u001b[39m, a\ttab, a bell\u0007 and \u007f"), "red, a?tab, a bell? and ?", "its ANSI escape sequences dropped, the rest shown as ?");
            assert.equal(_describeReason(undefined), "undefined");

            assert.equal(_describeReason(strRepeat("y", 200)), strRepeat("y", 200), "200 characters are shown whole");
            assert.equal(_describeReason(strRepeat("x", 201)), strRepeat("x", 197) + "...");
        });

        it("shows a reason with no text of its own", () => {
            const throwing = {
                toString: () => {
                    throw new Error("no text");
                }
            };

            assert.equal(_describeReason(Object.create(null)), "a value with no text of its own");
            assert.equal(_describeReason(throwing), "a value with no text of its own");
        });
    });
});
