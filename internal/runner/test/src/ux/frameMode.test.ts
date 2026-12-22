/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as tripwire from "@nevware21/tripwire";
import { assert } from "@nevware21/tripwire";
import { createRunnerHost } from "../../../src/client/runnerHost";
import { RUNNING_NAME, SIGNAL_ALIVE, SIGNAL_LEFT, SIGNAL_NAME } from "../../../src/shared/liveness";
import { installDefineRegistry } from "../../../src/shared/moduleLoader";
import { uxDom } from "../support/uxDom";

/**
 * The test frame: the page the interactive runner loads in an iframe to run the browser target's tests.
 * It fetches the run payload, reports the suites it finds to the page above it, runs them when asked,
 * and streams their progress back in batches. Here its window, `fetch` and parent are stood in for,
 * and the real tripwire runs the tests.
 */

uxDom();
// eslint-disable-next-line @typescript-eslint/no-var-requires
const frameMode: typeof import("../../../src/ux/browser/ui/frame-mode") = require("../../../src/ux/browser/ui/frame-mode");

describe("ux frame mode", function () {
    this.timeout(30000);

    const g = globalThis as any;
    const saved: { [name: string]: any } = {};
    let posted: any[];
    // The origin each message in posted was sent to, kept apart so that no message's own fields hide it
    let postedTo: string[];
    let listeners: { [type: string]: (evt: any) => void };
    let frameWindow: any;
    // What the stopped suite ran, and how many more of its runs ask to stop
    let cleanedUp: string[] = [];
    let stopsLeft = 0;
    // The pagehide events the leaving test gives the frame, as its browser would on a reload or a link
    let leaveEvents: any[] = [];
    // The timeout, slow threshold and retries each hook and test of the settings suite ran with
    let ranWith: { [name: string]: number[] } = {};
    let orgConsole: { [level: string]: any };

    const ORIGIN = "http://localhost:4321";

    // A message from the runner's page: the frame's parent, on the frame's own origin
    function send(data: any, from?: { source?: any, origin?: string }): void {
        listeners.message({ data: data, source: from && "source" in from ? from.source : frameWindow.parent, origin: from && from.origin || ORIGIN });
    }

    const PAYLOAD = {
        tripwireModuleId: "/tripwire",
        entryIds: [ "/test/a" ],
        coverageOnlyIds: [ "/src/extra", "/not-in-the-bundle" ],
        settings: { reporter: [ "dot" ] }
    };

    // The page's modules, as the frame's bundle would have defined them
    function defineModules(win: any): void {
        installDefineRegistry(win);
        win.__tripwireDefine__("/tripwire", (_require: any, module: any) => {
            module.exports = tripwire;
        });
        // As it is in a page of its own, where the configuration the frame sets is the one its runner copies:
        // here it is that of the run this test is in, and a runner copies the configuration outside any run
        win.__tripwireDefine__("/tripwire-alone", (_require: any, module: any) => {
            module.exports = Object.assign({}, tripwire, {
                createTestRunner: (suite: any) => tripwire.createTestRunner(suite, createRunnerHost(tripwire as any, null))
            });
        });
        win.__tripwireDefine__("/test/a", (require: any) => {
            const tw = require("/tripwire");
            tw.describe("frame suite", () => {
                tw.it("passes", () => {
                    tw.assert.equal(1, 1);
                });
                tw.it("fails", () => {
                    tw.assert.equal(1, 2);
                });
            });
        });
        win.__tripwireDefine__("/test/failFirst", (require: any) => {
            const tw = require("/tripwire");
            tw.describe("fails first", () => {
                tw.it("fails", () => {
                    tw.assert.equal(1, 2);
                });
                tw.it("would pass", () => {
                    tw.assert.equal(1, 1);
                });
            });
        });
        // The page's Stop arrives while the first test runs; the suite's after hooks record that they ran
        win.__tripwireDefine__("/test/stopper", (require: any) => {
            const tw = require("/tripwire");
            tw.describe("stopped", () => {
                tw.afterEach(() => {
                    cleanedUp.push("afterEach");
                });
                tw.after(() => {
                    cleanedUp.push("after");
                });
                tw.it("asks to stop", () => {
                    if (stopsLeft > 0) {
                        stopsLeft--;
                        send({ kind: "stop" });
                    }
                });
                tw.it("runs unless stopped", () => {
                    cleanedUp.push("ran");
                });
            });
        });
        win.__tripwireDefine__("/test/leaves", (require: any) => {
            const tw = require("/tripwire");
            tw.describe("leaving", () => {
                tw.it("follows a link", () => {
                    leaveEvents.forEach((evt) => listeners.pagehide(evt));
                });
            });
        });
        // Its second test starts more than a second after the run did, the most the CLI waits to hear of it
        win.__tripwireDefine__("/test/slow", (require: any) => {
            const tw = require("/tripwire");
            tw.describe("slow", () => {
                tw.it("takes over a second", () => new Promise<void>((resolve) => setTimeout(resolve, 1100)));
                tw.it("starts after it", () => {
                    tw.assert.ok(true);
                });
            });
        });
        win.__tripwireDefine__("/test/settings", (require: any) => {
            const tw = require("/tripwire");
            const note = (name: string) => function (this: any) {
                ranWith[name] = [ this.timeout(), this.slow(), this.retries() ];
            };
            tw.describe("settings", () => {
                tw.before(note("before"));
                tw.it("sets none of its own", note("test"));
                tw.describe("of its own", function (this: any) {
                    this.timeout(20000);
                    this.slow(300);
                    this.retries(1);
                    tw.before(note("own before"));
                    tw.it("has its suite's", note("own test"));
                });
                tw.after(note("after"));
            });
        });
        win.__tripwireDefine__("/src/extra", (_require: any, module: any) => {
            module.exports = "loaded for coverage";
        });
    }

    // Lets every timer, and the work it queues, run: a run the frame starts posts its events as microtasks,
    // and its runDone from a 0ms timer, so one that had started would have posted them by now
    async function settle(): Promise<void> {
        for (let round = 0; round < 3; round++) {
            for (let lp = 0; lp < 10; lp++) {
                await new Promise((resolve) => setImmediate(resolve));
            }

            await new Promise((resolve) => setTimeout(resolve, 0));
        }
    }

    async function waitFor(kind: string): Promise<any> {
        for (let lp = 0; lp < 500; lp++) {
            const found = posted.filter((msg) => msg.kind === kind)[0];
            if (found) {
                return found;
            }

            await new Promise((resolve) => setTimeout(resolve, 5));
        }

        throw new Error("the frame never posted " + kind + ": " + JSON.stringify(posted.map((msg) => msg.kind)));
    }

    function lifecycle(): any[] {
        const events: any[] = [];
        posted.filter((msg) => msg.kind === "lifecycleBatch").forEach((msg) => events.push(...msg.events));

        return events;
    }

    async function initialize(payload: any, fetchError?: Error): Promise<void> {
        g.fetch = (url: string) => {
            if (url !== "http://localhost:4321/api/payload-browser") {
                return Promise.reject(new Error("unexpected fetch " + url));
            }

            return fetchError ? Promise.reject(fetchError) : Promise.resolve({ json: () => Promise.resolve(payload) });
        };

        await frameMode.frameInitialize();
    }

    beforeEach(() => {
        posted = [];
        postedTo = [];
        listeners = {};
        leaveEvents = [];
        ranWith = {};
        // The CLI's binding is only there for the tests that give it
        [ "window", "fetch", "location", SIGNAL_NAME ].forEach((name) => {
            saved[name] = g[name];
        });

        frameWindow = {
            parent: {
                postMessage: (msg: any, origin: string) => {
                    posted.push(msg);
                    postedTo.push(origin);
                }
            },
            addEventListener: (type: string, fn: (evt: any) => void) => {
                listeners[type] = fn;
            }
        };
        defineModules(frameWindow);
        g.window = frameWindow;
        g.location = { href: ORIGIN + "/__tripwire__/test-frame", origin: ORIGIN };

        // The frame sends the console to the page for good
        orgConsole = { log: console.log, info: console.info, warn: console.warn, error: console.error };
    });

    afterEach(() => {
        Object.keys(orgConsole).forEach((level) => {
            (console as any)[level] = orgConsole[level];
        });
        Object.keys(saved).forEach((name) => {
            if (saved[name] === undefined) {
                delete g[name];
            } else {
                g[name] = saved[name];
            }
        });
    });

    it("tells the page it is ready, with the suites and tests it found", async () => {
        await initialize(PAYLOAD);

        const ready = posted[0];
        assert.equal(ready.kind, "ready");
        assert.equal(postedTo[0], "/", "to the runner's page alone, on the frame's own origin");
        assert.includes(JSON.stringify(ready.discovery), "frame suite");
        assert.includes(JSON.stringify(ready.discovery), "fails");
        assert.isFunction(listeners.message);
    });

    it("runs the tests when asked, streaming their progress and then the results", async () => {
        await initialize(PAYLOAD);
        frameWindow.__coverage__ = { "a.js": {} };

        send({ kind: "run", selection: {} });
        const done = await waitFor("runDone");

        assert.equal(done.summary.total, 2);
        assert.equal(done.summary.passed, 1);
        assert.equal(done.summary.failed, 1);
        assert.deepEqual(done.coverage, { "a.js": {} });

        const events = lifecycle();
        assert.deepEqual(events.filter((evt) => evt.kind === "testStart").map((evt) => evt.testName), [ "passes", "fails" ]);
        assert.deepEqual(events.filter((evt) => evt.kind === "testDone").map((evt) => [ evt.testName, evt.endStatus ]), [ [ "passes", "passed" ], [ "fails", "failed" ] ]);
        assert.includes(events.filter((evt) => evt.kind === "testDone")[1].endErrorText, "expected 1 to equal 2");
        assert.isTrue(events.filter((evt) => evt.kind === "suiteStart").length >= 1);
        assert.isTrue(events.filter((evt) => evt.kind === "suiteDone").length >= 1);

        const asserts = events.filter((evt) => evt.kind === "assert");
        assert.isTrue(asserts[0].passed);
        const failed = asserts.filter((evt) => !evt.passed)[0];
        assert.includes(failed.errorText, "expected 1 to equal 2");
        assert.equal(failed.expected, "2", "the values go with the failure, for the page to show");
        assert.equal(failed.actual, "1");
        assert.isFalse("expected" in asserts[0], "a pass has none");
    });

    it("sends the reporter's console output to the page", async () => {
        await initialize(Object.assign({}, PAYLOAD, { settings: { reporter: [ "spec" ], slow: 10, trace: true } }));

        send({ kind: "run" });
        await waitFor("runDone");

        const logged = posted.filter((msg) => msg.kind === "log").map((msg) => msg.message).join("\n");
        assert.includes(logged, "frame suite");
    });

    it("runs only the selected test", async () => {
        await initialize(PAYLOAD);

        send({ kind: "run", selection: { testTitle: "frame suite > passes" } });
        const done = await waitFor("runDone");

        assert.equal(done.summary.passed, 1);
        assert.equal(done.summary.failed, 0);
    });

    it("stops at the first failure with bail", async () => {
        await initialize(Object.assign({}, PAYLOAD, { entryIds: [ "/test/failFirst" ], settings: { reporter: [ "dot" ], bail: true } }));

        send({ kind: "run" });
        const done = await waitFor("runDone");

        assert.equal(done.summary.failed, 1);
        assert.equal(done.summary.passed, 0, "nothing runs after the failure");
    });

    it("runs hooks and tests with the run's timeout, slow threshold and retries, other than those a suite set for itself", async () => {
        const before = tripwire.assertConfig.timeout;
        await initialize(Object.assign({}, PAYLOAD, {
            tripwireModuleId: "/tripwire-alone",
            entryIds: [ "/test/settings" ],
            settings: { reporter: [ "dot" ], timeout: 5000, slow: 200, retries: 3 }
        }));

        send({ kind: "run", selection: {} });
        const done = await waitFor("runDone");

        assert.equal(done.summary.passed, 2);
        assert.deepEqual(ranWith.test, [ 5000, 200, 3 ]);
        assert.deepEqual(ranWith["own test"], [ 20000, 300, 1 ]);
        assert.equal(ranWith.before[0], 5000, "a hook too");
        assert.equal(ranWith.after[0], 5000);
        assert.equal(ranWith["own before"][0], 20000);
        assert.equal(tripwire.assertConfig.timeout, before, "put back once the run is over");
    });

    it("skips the suites and tests yet to start on Stop, but still runs the after hooks of what had, before Run Again reuses the frame", async () => {
        cleanedUp = [];
        stopsLeft = 1;
        await initialize(Object.assign({}, PAYLOAD, { entryIds: [ "/test/stopper" ] }));

        send({ kind: "run" });
        const done = await waitFor("runDone");

        assert.deepEqual(cleanedUp, [ "afterEach", "after" ], "the after hooks ran; the test after the Stop did not");
        assert.deepEqual(lifecycle().filter((evt) => evt.kind === "testDone").map((evt) => [ evt.testName, evt.endStatus ]),
            [ [ "asks to stop", "passed" ], [ "runs unless stopped", "skipped" ] ]);
        assert.deepEqual([ done.summary.passed, done.summary.failed, done.summary.skipped ], [ 1, 0, 1 ], "the test it never ran skipped, not failed");

        // Run Again, in the same frame: the Stop was the last run's alone
        posted = [];
        cleanedUp = [];
        send({ kind: "run" });
        const again = await waitFor("runDone");

        assert.deepEqual(cleanedUp, [ "afterEach", "ran", "afterEach", "after" ]);
        assert.deepEqual(lifecycle().filter((evt) => evt.kind === "testDone").map((evt) => [ evt.testName, evt.endStatus ]),
            [ [ "asks to stop", "passed" ], [ "runs unless stopped", "passed" ] ]);
        assert.equal(again.summary.passed, 2);
    });

    it("stops a run the page asks it to stop", async () => {
        await initialize(PAYLOAD);

        send({ kind: "run" });
        send({ kind: "stop" });
        const done = await waitFor("runDone");

        assert.equal(done.summary.passed, 0, "nothing ran once stopped");
    });

    it("ignores a message that is not for it", async () => {
        await initialize(PAYLOAD);

        send(null);
        send({ other: true });

        assert.deepEqual(posted.map((msg) => msg.kind), [ "ready" ]);
    });

    it("runs for the runner's page alone: its parent, on its own origin", async () => {
        await initialize(PAYLOAD);

        // Another site's page that framed it, a window it opened, or no window at all
        send({ kind: "run" }, { origin: "https://attacker.example" });
        send({ kind: "run" }, { source: { postMessage: () => {} } });
        send({ kind: "run" }, { source: null });
        await settle();
        assert.deepEqual(posted.map((msg) => msg.kind), [ "ready" ], "nothing ran, and nothing more was sent");

        send({ kind: "run" });
        const done = await waitFor("runDone");
        assert.equal(done.summary.total, 2, "the runner's page is heard");
        assert.deepEqual(postedTo.filter((to) => to !== "/"), [], "everything went to its own origin alone");
    });

    it("reports a payload it cannot fetch", async () => {
        await initialize(PAYLOAD, new Error("connection refused"));

        assert.equal(posted[0].kind, "runError");
        assert.includes(posted[0].error, "connection refused");
    });

    it("reports the module scripts that failed to load, before or during a run", async () => {
        frameWindow.__tripwireModuleLoadErrors__ = [ "/test/broken.js" ];
        await initialize(PAYLOAD);
        assert.includes(posted[0].error, "Failed to load 1 module script(s): /test/broken.js");

        posted = [];
        delete frameWindow.__tripwireModuleLoadErrors__;
        await initialize(PAYLOAD);
        frameWindow.__tripwireModuleLoadErrors__ = [ "/test/late.js" ];
        send({ kind: "run" });

        assert.includes((await waitFor("runError")).error, "Failed to load 1 module script(s): /test/late.js");
    });

    it("logs an error thrown once the run is over, as a timer the tests left would, with where it was thrown", async () => {
        await initialize(PAYLOAD);
        send({ kind: "run" });
        await waitFor("runDone");

        const handled = frameWindow.onerror("Uncaught Error: left by a timer", ORIGIN + "/test/a.js", 3, 5, undefined);

        // The reporter's failures are logged as errors too
        const logged = posted.filter((msg) => msg.kind === "log" && msg.level === "error" && msg.message.indexOf("nothing caught") !== -1).map((msg) => msg.message);
        assert.equal(logged.length, 1);
        assert.includes(logged[0], "An error was thrown that nothing caught, while no test was running: Error: left by a timer");
        assert.includes(logged[0], "/test/a.js:3:5");
        assert.isFalse(handled, "and the browser logs it too, as it is no test's");
    });

    it("tells the runner's page which test was running when the tests' page was left", async () => {
        // One a test made up is no page being left, and the page has already heard of the run's end
        leaveEvents = [ { isTrusted: false }, { isTrusted: true } ];
        await initialize(Object.assign({}, PAYLOAD, { entryIds: [ "/test/leaves" ] }));
        send({ kind: "run" });
        await waitFor("runDone");
        listeners.pagehide({ isTrusted: true });

        const errors = posted.filter((msg) => msg.kind === "runError").map((msg) => msg.error);
        assert.deepEqual(errors, [ "The tests' page was reloaded, or left for another, while this was running: leaving > follows a link" ]);
    });

    it("tells the CLI which test was running when the tests' page was left, rather than the runner's page", async () => {
        const sent: string[] = [];
        g[SIGNAL_NAME] = (signal: string) => sent.push(signal);
        leaveEvents = [ { isTrusted: true } ];
        await initialize(Object.assign({}, PAYLOAD, { entryIds: [ "/test/leaves" ] }));
        send({ kind: "run" });
        await waitFor("runDone");

        // A page the client tests loaded goes on saying it is alive
        assert.deepEqual(sent.filter((signal) => signal !== SIGNAL_ALIVE), [ SIGNAL_LEFT + "leaving > follows a link" ]);
        assert.equal(posted.filter((msg) => msg.kind === "runError").length, 0, "the CLI reports it");
    });

    it("tells the CLI it is alive when a test starts more than a second after it last did", async () => {
        // With what was running as each was sent: a page the client tests loaded goes on saying it is alive
        const sent: string[] = [];
        g[SIGNAL_NAME] = (signal: string) => sent.push(signal + " during " + (frameWindow[RUNNING_NAME] ? frameWindow[RUNNING_NAME]() : ""));
        await initialize(Object.assign({}, PAYLOAD, { entryIds: [ "/test/slow" ] }));
        send({ kind: "run" });
        const done = await waitFor("runDone");

        assert.equal(done.summary.passed, 2);
        assert.equal(sent.filter((entry) => entry === SIGNAL_ALIVE + " during slow > starts after it").length, 1, "as the second test started: " + JSON.stringify(sent));
    });
});
