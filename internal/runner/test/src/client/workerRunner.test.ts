/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as tripwire from "@nevware21/tripwire";
import { assert } from "@nevware21/tripwire";
import { startWorkerRunner } from "../../../src/client/workerRunner";

/**
 * The script the worker target runs inside its web worker: it loads the bundled test modules, runs them
 * with tripwire, and posts its progress and results back to the page. Here it runs on node with the
 * worker's global, script loading and messages stood in for, and the real tripwire as the runtime.
 */
describe("client worker runner", function () {
    this.timeout(30000);

    const g = globalThis as any;
    let messages: any[];
    let scripts: { [url: string]: () => void };
    // The after hooks the stopped suite ran
    let cleanedUp: string[] = [];
    // The timeout, slow threshold and retries each hook and test of the settings suite ran with
    let ranWith: { [name: string]: number[] } = {};

    // The modules the page would serve: tripwire itself, and a test module using it
    function defineModules(scope: any): void {
        scripts = {
            "/tripwire.js": () => scope.__tripwireDefine__("/tripwire", (_require: any, module: any) => {
                module.exports = tripwire;
            }),
            "/test/a.js": () => scope.__tripwireDefine__("/test/a", (require: any) => {
                const tw = require("/tripwire");
                tw.describe("worker suite", () => {
                    tw.it("passes", () => {
                        tw.assert.equal(1, 1);
                    });
                    tw.it("fails", () => {
                        tw.assert.equal(1, 2);
                    });
                });
            }),
            "/test/failFirst.js": () => scope.__tripwireDefine__("/test/failFirst", (require: any) => {
                const tw = require("/tripwire");
                tw.describe("fails first", () => {
                    tw.it("fails", () => {
                        tw.assert.equal(1, 2);
                    });
                    tw.it("would pass", () => {
                        tw.assert.equal(1, 1);
                    });
                });
            }),
            // The page's Stop arrives while the first test runs, as it would mid-run
            "/test/stopper.js": () => scope.__tripwireDefine__("/test/stopper", (require: any) => {
                const tw = require("/tripwire");
                tw.describe("stopped", () => {
                    tw.afterEach(() => {
                        cleanedUp.push("afterEach");
                    });
                    tw.after(() => {
                        cleanedUp.push("after");
                    });
                    tw.it("asks to stop", () => {
                        scope.onmessage({ data: { kind: "stop" } });
                    });
                    tw.it("never runs", () => {
                        tw.assert.fail("ran after Stop");
                    });
                });
            }),
            // What its loading leaves running throws before any test starts, as a browser reports it
            "/test/leaky.js": () => scope.__tripwireDefine__("/test/leaky", (require: any) => {
                const tw = require("/tripwire");
                scope.onerror("Uncaught Error: left while loading", "/test/leaky.js", 2, 9, undefined);
                tw.describe("leaky", () => {
                    tw.it("passes", () => {
                        tw.assert.equal(1, 1);
                    });
                });
            }),
            "/test/settings.js": () => scope.__tripwireDefine__("/test/settings", (require: any) => {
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
                        tw.it("has its suite's", note("own test"));
                    });
                });
            }),
            "/src/extra.js": () => scope.__tripwireDefine__("/src/extra", (_require: any, module: any) => {
                module.exports = "only loaded for coverage";
            }),
            "/broken.js": () => {
                throw new Error("unexpected token");
            }
        };
    }

    function payload(extra?: any): any {
        return Object.assign({
            moduleUrls: { tripwire: "/tripwire.js", a: "/test/a.js", extra: "/src/extra.js" },
            tripwireModuleId: "/tripwire",
            entryIds: [ "/test/a" ],
            coverageOnlyIds: [ "/src/extra", "/not-in-the-bundle" ],
            settings: { reporter: [ "dot" ] }
        }, extra || {});
    }

    // Sends one message to a freshly started worker runner and collects what it posts back. The
    // runner bridges the console into its messages for good, so the console is put back afterwards.
    async function post(data: any): Promise<any[]> {
        const scope: any = {
            postMessage: (msg: any) => messages.push(msg)
        };
        const orgConsole = { log: console.log, info: console.info, warn: console.warn, error: console.error };

        g.self = scope;
        g.importScripts = (url: string) => {
            if (!scripts[url]) {
                throw new Error("404 " + url);
            }

            scripts[url]();
        };

        try {
            defineModules(scope);
            startWorkerRunner();
            await scope.onmessage({ data: data });
        } finally {
            console.log = orgConsole.log;
            console.info = orgConsole.info;
            console.warn = orgConsole.warn;
            console.error = orgConsole.error;
            delete g.self;
            delete g.importScripts;
        }

        return messages;
    }

    function ofKind(kind: string): any[] {
        return messages.filter((msg) => msg.kind === kind);
    }

    beforeEach(() => {
        messages = [];
    });

    it("runs the test modules and posts the summary", async () => {
        await post({ payload: payload(), autoFinish: true });

        const result = messages[messages.length - 1];
        assert.equal(result.summary.total, 2);
        assert.equal(result.summary.passed, 1);
        assert.equal(result.summary.failed, 1);
        assert.isNull(result.coverage);
        assert.equal(ofKind("testStart").length, 0, "no progress for a run that finishes on its own");
    });

    it("posts each suite, test and assertion as it runs for the interactive page", async () => {
        await post({ payload: payload() });

        assert.deepEqual(ofKind("suiteStart").map((msg) => msg.suiteParts), [ [ "worker suite" ] ]);
        assert.deepEqual(ofKind("testStart").map((msg) => msg.testName), [ "passes", "fails" ]);
        assert.deepEqual(ofKind("testDone").map((msg) => [ msg.testName, msg.endStatus ]), [ [ "passes", "passed" ], [ "fails", "failed" ] ]);
        assert.equal(ofKind("suiteDone").length, 1);

        const asserts = ofKind("assert");
        assert.isTrue(asserts.length >= 2);
        assert.isTrue(asserts[0].passed);
        assert.equal(asserts[0].testName, "passes");
        const failed = asserts.filter((msg) => !msg.passed)[0];
        assert.equal(failed.testName, "fails");
        assert.includes(failed.errorText, "expected 1 to equal 2");
        assert.equal(failed.expected, "2", "the values go with the failure, for the page to show");
        assert.equal(failed.actual, "1");
    });

    it("sends the reporter's console output to the page", async () => {
        await post({ payload: payload({ settings: { reporter: [ "spec" ], slow: 10, trace: true } }), autoFinish: true });

        const logged = ofKind("log").map((msg) => msg.message).join("\n");
        assert.includes(logged, "worker suite");
        assert.includes(logged, "passes");
    });

    it("stops at the first failure with bail", async () => {
        const failFirst = { moduleUrls: { tripwire: "/tripwire.js", failFirst: "/test/failFirst.js" }, entryIds: [ "/test/failFirst" ] };

        await post({ payload: payload(Object.assign({ settings: { reporter: [ "dot" ] } }, failFirst)), autoFinish: true });
        assert.equal(messages[messages.length - 1].summary.passed, 1, "without bail the second test runs");

        messages = [];
        await post({ payload: payload(Object.assign({ settings: { bail: true, reporter: [ "dot" ] } }, failFirst)), autoFinish: true });
        const result = messages[messages.length - 1];
        assert.equal(result.summary.failed, 1);
        assert.equal(result.summary.passed, 0, "nothing runs after the failure");
    });

    it("skips the tests not yet started once the page asks it to stop, and runs in full next time", async () => {
        const stopper = { moduleUrls: { tripwire: "/tripwire.js", stopper: "/test/stopper.js" }, entryIds: [ "/test/stopper" ] };

        cleanedUp = [];
        await post({ payload: payload(stopper) });
        assert.deepEqual(cleanedUp, [ "afterEach", "after" ], "the after hooks of what had started still clean up: only suites and tests are skipped");

        assert.deepEqual(ofKind("testStart").map((msg) => msg.testName), [ "asks to stop" ], "the test after Stop never starts");
        assert.deepEqual(ofKind("testDone").map((msg) => [ msg.testName, msg.endStatus ]), [ [ "asks to stop", "passed" ], [ "never runs", "skipped" ] ],
            "it never ran, so it is skipped -- not failed -- as the browser target's frame does");
        const summary = messages[messages.length - 1].summary;
        assert.deepEqual([ summary.passed, summary.failed, summary.skipped ], [ 1, 0, 1 ], "and counted so");
        assert.equal(ofKind("assert").filter((msg) => !msg.passed).length, 0, "and nothing of it ran");

        messages = [];
        await post({ payload: payload() });
        assert.deepEqual(ofKind("testStart").map((msg) => msg.testName), [ "passes", "fails" ], "a Stop is for the run it arrived in");
    });

    it("only runs the test the page selected, with the run's timeout", async () => {
        await post({ payload: payload({ settings: { timeout: 1234, reporter: [ "dot" ] } }), selection: { testTitle: "worker suite > passes" }, autoFinish: true });

        const result = messages[messages.length - 1];
        assert.equal(result.summary.passed, 1);
        assert.equal(result.summary.failed, 0);
    });

    it("runs hooks and tests with the run's timeout, slow threshold and retries, other than those a suite set for itself", async () => {
        ranWith = {};
        await post({
            payload: payload({
                moduleUrls: { tripwire: "/tripwire.js", settings: "/test/settings.js" },
                entryIds: [ "/test/settings" ],
                settings: { timeout: 5000, slow: 200, retries: 3, reporter: [ "dot" ] }
            }),
            autoFinish: true
        });

        assert.equal(ranWith.before[0], 5000, "a hook too");
        assert.deepEqual(ranWith.test, [ 5000, 200, 3 ]);
        assert.deepEqual(ranWith["own test"], [ 20000, 300, 1 ]);
    });

    it("posts the error when the run cannot start", async () => {
        await post({ payload: payload({ tripwireModuleId: "/not-defined" }), autoFinish: true });

        assert.includes(messages[messages.length - 1].error, "Cannot find module '/not-defined'");
    });

    it("posts the module scripts that failed to load", async () => {
        await post({ payload: payload({ moduleUrls: { tripwire: "/tripwire.js", broken: "/broken.js", gone: "/gone.js" } }) });

        const error = messages[messages.length - 1].error;
        assert.includes(error, "Failed to load 2 worker module script(s): /broken.js (unexpected token), /gone.js (404 /gone.js)");
    });

    describe("an error nothing caught while no test was running", () => {
        const leaky = { moduleUrls: { tripwire: "/tripwire.js", leaky: "/test/leaky.js" }, entryIds: [ "/test/leaky" ] };

        function logged(): string[] {
            return ofKind("log").filter((msg) => msg.level === "error" && msg.message.indexOf("nothing caught") !== -1).map((msg) => msg.message);
        }

        it("is logged for the interactive page, with where it was thrown, and is in the run's results", async () => {
            await post({ payload: payload(leaky) });

            // Not marked as uncaught as well, as the run's test runner marked it, which the line already says
            assert.deepEqual(logged(), [ "An error was thrown that nothing caught, while no test was running: Error: left while loading\n    at /test/leaky.js:2:9" ]);
            const summary = messages[messages.length - 1].summary;
            assert.equal(summary.passed, 1);
            assert.includes(summary.uncaughtErrors[0].message, "left while loading");
        });

        it("is left to the CLI, which reports its run's own, when the run finishes on its own", async () => {
            await post({ payload: payload(leaky), autoFinish: true });

            assert.deepEqual(logged(), []);
            assert.includes(messages[messages.length - 1].summary.uncaughtErrors[0].message, "left while loading");
        });
    });

    describe("discover", () => {
        it("posts the suites and tests the modules declare", async () => {
            await post({ kind: "discover", payload: payload() });

            const discovery = ofKind("discovery")[0];
            assert.isUndefined(discovery.error);
            assert.includes(JSON.stringify(discovery.discovery), "worker suite");
            assert.includes(JSON.stringify(discovery.discovery), "fails");
        });

        it("posts an empty discovery with the error when the modules cannot be loaded", async () => {
            await post({ kind: "discover", payload: payload({ entryIds: [ "/not-defined" ] }) });

            const discovery = ofKind("discovery")[0];
            assert.includes(discovery.error, "Cannot find module '/not-defined'");
            assert.isObject(discovery.discovery);
        });
    });
});
