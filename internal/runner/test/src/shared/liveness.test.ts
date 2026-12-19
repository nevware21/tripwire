/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import {
    afterEach as selfAfterEach, assert, beforeEach as selfBeforeEach, createSuite, createTestRunner, describe as selfDescribe, it as selfIt, useSuite
} from "@nevware21/tripwire";
import { repeatSignal, RUNNING_NAME, SIGNAL_ALIVE, SIGNAL_NAME, signalCli, trackProgress } from "../../../src/shared/liveness";
import { runnerTimers } from "../../../src/shared/timers";

function contextOf(value: any): any {
    return { v: value };
}

function suiteNamed(...names: string[]): any {
    let suite: any = { description: "(root)", parent: null };
    names.forEach((name) => {
        suite = { description: name, parent: suite };
    });

    return suite;
}

/**
 * What a page under Puppeteer tells the CLI while its tests run, by which the CLI tells one that will never
 * finish from one that is only slow.
 */
describe("shared liveness", () => {
    describe("signalCli", () => {
        const gbl: any = globalThis;

        afterEach(() => {
            delete gbl[SIGNAL_NAME];
        });

        it("calls the function the CLI added, when it added one", () => {
            const sent: string[] = [];

            assert.isFalse(signalCli(SIGNAL_ALIVE), "an interactive run's page has no CLI to tell");

            gbl[SIGNAL_NAME] = (signal: string) => sent.push(signal);
            assert.isTrue(signalCli(SIGNAL_ALIVE));
            assert.deepEqual(sent, [ SIGNAL_ALIVE ]);
        });
    });

    describe("repeatSignal", () => {
        let org: any[];
        let scheduled: Array<{ fn: () => void, ms: number }>;
        let unrefs: number;

        beforeEach(() => {
            org = runnerTimers.slice(0);
            scheduled = [];
            unrefs = 0;
            runnerTimers[0] = ((fn: () => void, ms: number) => {
                scheduled.push({ fn: fn, ms: ms });

                return {
                    unref: () => {
                        unrefs++;
                    },
                    ref: () => {}
                };
            }) as any;
            runnerTimers[1] = (() => {}) as any;
        });

        afterEach(() => {
            runnerTimers[0] = org[0];
            runnerTimers[1] = org[1];
        });

        it("signals now and each second after, until it is stopped", () => {
            let signals = 0;

            const stop = repeatSignal(() => {
                signals++;
            });
            assert.equal(signals, 1);
            assert.deepEqual([ scheduled.length, scheduled[0].ms, unrefs ], [ 1, 1000, 1 ], "a timer that does not keep a process going");

            scheduled[0].fn();
            assert.equal(signals, 2);

            stop();
            scheduled[1].fn();
            assert.equal(signals, 2);
            assert.equal(scheduled.length, 2, "nothing more is scheduled");
        });
    });

    describe("trackProgress", () => {
        it("keeps the title of the test, or the hook, that is running, for the CLI to ask for", () => {
            const scope: any = {};
            const progress = trackProgress(scope, () => {});

            assert.equal(scope[RUNNING_NAME](), "");
            assert.deepEqual(Object.keys(scope), [], "a listing of the page's globals leaves it out");

            progress.listener.onStart({}, contextOf({ suite: suiteNamed("outer", "inner") }));
            assert.equal(progress.running(), "", "a suite is not what is running");

            progress.listener.onStart({}, contextOf({ suite: suiteNamed("outer", "inner"), test: { description: "a test" } }));
            assert.equal(scope[RUNNING_NAME](), "outer > inner > a test");
            progress.listener.onDone({}, contextOf({ suite: suiteNamed("outer", "inner"), test: { description: "a test" } }));
            assert.equal(scope[RUNNING_NAME](), "");

            progress.listener.onStart({}, contextOf({ suite: suiteNamed("outer"), hook: { name: "setUp" } }));
            assert.equal(scope[RUNNING_NAME](), "the hook \"setUp\" of outer");
            progress.listener.onStart({}, contextOf({ suite: suiteNamed(), hook: {} }));
            assert.equal(scope[RUNNING_NAME](), "a hook");

            progress.listener.onStart({}, undefined);
            assert.equal(scope[RUNNING_NAME](), "a hook", "an event without a context says nothing");
        });

        it("names the test again once its beforeEach, or afterEach, hook ends, as their events come inside its own", () => {
            const progress = trackProgress({}, () => {});
            const test = contextOf({ suite: suiteNamed("outer", "api"), test: { description: "fetches" } });
            // As core sends them: a test's hook names the test, and the test's suite, wherever it was declared
            const hookOf = (name: string) => contextOf({ suite: test.v.suite, test: test.v.test, hook: { name: name } });

            progress.listener.onStart({}, test);
            progress.listener.onStart({}, hookOf("set up"));
            assert.equal(progress.running(), "the hook \"set up\" of outer > api");
            progress.listener.onDone({}, hookOf("set up"));
            assert.equal(progress.running(), "outer > api > fetches", "its body is still to run");
            progress.listener.onStart({}, hookOf("tear down"));
            progress.listener.onDone({}, hookOf("tear down"));
            assert.equal(progress.running(), "outer > api > fetches", "its done event is still to come");
            progress.listener.onDone({}, test);
            assert.equal(progress.running(), "");

            progress.listener.onStart({}, contextOf({ suite: suiteNamed("outer"), hook: { name: "clean up" } }));
            progress.listener.onDone({}, contextOf({ suite: suiteNamed("outer"), hook: { name: "clean up" } }));
            assert.equal(progress.running(), "", "an after hook names no test to go on with");
        });

        it("names the test whose body is running, after hooks of a suite it is nested in have run, with the events core sends", async () => {
            const progress = trackProgress({}, () => {});
            let inBody = "";
            const suite = createSuite();
            useSuite(suite, () => {
                selfDescribe("outer", () => {
                    selfBeforeEach(() => {});
                    selfAfterEach(() => {});
                    selfDescribe("api", () => {
                        selfIt("fetches", () => {
                            inBody = progress.running();
                        });
                    });
                });
            });

            const runner = createTestRunner(suite);
            runner.addListener(progress.listener);
            await runner.run();

            assert.equal(inBody, "outer > api > fetches");
            assert.equal(progress.running(), "", "once the run is over");
        });

        it("signals as tests start, but no more than once a second", async () => {
            let signals = 0;
            const progress = trackProgress({}, () => {
                signals++;
            });
            const start = () => progress.listener.onStart({}, contextOf({ test: { description: "t" } }));

            start();
            start();
            assert.equal(signals, 0, "the page has only just signalled");

            await new Promise((resolve) => setTimeout(resolve, 1050));
            start();
            start();
            assert.equal(signals, 1);
        });
    });
});
