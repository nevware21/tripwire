/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { createPromise } from "@nevware21/ts-async";
import { arrForEach, ICachedValue, scheduleTimeout } from "@nevware21/ts-utils";
import { assert } from "../../../src/assert/assertClass";
import { withHost } from "../../../src/config/configHost";
import { AbortError } from "../../../src/errors/abortError";
import { SkipError } from "../../../src/errors/skipError";
import { IListener } from "../../../src/interfaces/IListener";
import { IListenerContext } from "../../../src/interfaces/IListenerContext";
import { INotifyResult } from "../../../src/interfaces/INotifyResult";
import { IRunnerMetrics } from "../../../src/interfaces/runner/IRunnerMetrics";
import { ITestRunner } from "../../../src/interfaces/runner/ITestRunner";
import { ITestContext } from "../../../src/interfaces/suite/ITestContext";
import { after as selfAfter } from "../../../src/suite/after";
import { afterEach as selfAfterEach } from "../../../src/suite/afterEach";
import { before as selfBefore } from "../../../src/suite/before";
import { beforeEach as selfBeforeEach } from "../../../src/suite/beforeEach";
import { createTestNameFilter } from "../../../src/suite/filters/nameFilter";
import { ITestFilter } from "../../../src/suite/interfaces/ITestFilter";
import { ITestSuite } from "../../../src/suite/interfaces/ITestSuite";
import { TestStatus } from "../../../src/suite/interfaces/ITestStatus";
import { it as selfIt } from "../../../src/suite/it";
import { createTestRunner } from "../../../src/suite/runner";
import { createSuite, describe as selfDescribe, useSuite } from "../../../src/suite/suite";
import { eListenerAction } from "../../../src/types/ListenerAction";
import { eListenerEvent, ListenerEvent } from "../../../src/types/ListenerEvent";

function wait(ms: number): Promise<void> {
    return createPromise<void>((resolve) => {
        scheduleTimeout(resolve, ms);
    }) as any;
}

function build(define: () => void): ITestSuite {
    const root = createSuite();
    useSuite(root, define);

    return root;
}

/**
 * A listener that answers with `action` for the start (or end) of events of one type whose context
 * satisfies `match`, and records every event it is handed.
 */
function answering(when: "start" | "done", type: ListenerEvent, action: eListenerAction, reason?: string, match?: (ctx: IListenerContext) => boolean): IListener & { events: string[] } {
    const listener: IListener & { events: string[] } = {
        events: [],
        onStart: (event: ListenerEvent, lazy: ICachedValue<IListenerContext>): INotifyResult | void => {
            listener.events.push("start:" + event);
            if (when === "start" && event === type && (!match || match(lazy.v))) {
                return { action, reason };
            }
        },
        onDone: (event: ListenerEvent, lazy: ICachedValue<IListenerContext>): INotifyResult | void => {
            listener.events.push("done:" + event);
            if (when === "done" && event === type && (!match || match(lazy.v))) {
                return { action, reason };
            }
        }
    };

    return listener;
}

describe("runner behaviour", () => {

    describe("metrics", () => {
        it("should report only the counters and an explanation when metrics were not requested", async () => {
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("passes", () => {});
                });
            });

            const runner = createTestRunner(root);
            await runner.run();
            const metrics = runner.getMetrics();

            assert.isString(metrics.message, "the disabled explanation is attached");
            assert.includes(metrics.message, "metrics: true");
            assert.equal(metrics.counts.tests, 1);
            assert.equal(metrics.counts.passed, 1);
            assert.equal(metrics.trace.length, 0, "no trace without full metrics");
            assert.equal(metrics.perTestWaitRatios.length, 0);
            assert.equal(metrics.executionMode, "sync");
        });

        it("should capture the trace, samples, wait ratios and the retry and timeout diagnostics", async () => {
            let midRun: IRunnerMetrics = null;
            let runner: ITestRunner;
            const root = build(() => {
                selfDescribe("same", () => {
                    selfDescribe("same", () => {
                        selfBeforeEach("setup", () => {});
                        selfIt("sync passes", () => {});
                        selfIt("sync passes", () => {});
                        selfIt("async passes", () => wait(2));
                        selfIt("reads metrics while running", () => {
                            midRun = runner.getMetrics();
                        });
                        selfIt("fails then passes", function (this: ITestContext) {
                            this.retries(1);
                            if ((this.currentTest as any)._attempt === undefined) {
                                (this.currentTest as any)._attempt = 1;
                                throw new Error("first attempt fails");
                            }
                        });
                        selfIt("times out", function (this: ITestContext) {
                            this.timeout(10);
                            return createPromise<void>(() => {
                                // never settles
                            });
                        });
                    });
                });
            });

            runner = createTestRunner(root, undefined, { metrics: true });
            await runner.run();
            const metrics = runner.getMetrics();

            assert.isUndefined(metrics.message, "full metrics carry no disabled explanation");
            assert.equal(metrics.executionMode, "mixed");
            assert.isTrue(metrics.trace.length > 0);
            assert.isTrue(metrics.counts.hooks > 0);
            assert.equal(metrics.counts.timedOut, 1);
            assert.equal(metrics.counts.retries, 1);
            assert.isTrue(metrics.counts.suites >= 2);

            assert.isTrue(metrics.perTestWaitRatios.length > 0, "per test wait ratios are collected");
            const asyncRatio = metrics.perTestWaitRatios.filter((item) => item.name === "async passes")[0];
            assert.isObject(asyncRatio);
            assert.isTrue(asyncRatio.totalExecutionTime >= 0);

            assert.isTrue(metrics.slowestExecutions.byDuration.length > 0);
            assert.isTrue(metrics.slowestExecutions.byWaitTime.length > 0);

            assert.equal(metrics.retryDiagnostics.totalRetries, 1);
            assert.equal(metrics.retryDiagnostics.tests.length, 1);
            assert.equal(metrics.retryDiagnostics.tests[0].name, "fails then passes");

            assert.equal(metrics.timeoutDiagnostics.totalTimeouts, 1);
            assert.equal(metrics.timeoutDiagnostics.hotspots.length, 1);
            assert.equal(metrics.timeoutDiagnostics.hotspots[0].timedOut, 1);

            const compression = metrics.traceCompression;
            assert.equal(compression.totalEvents, metrics.trace.length);
            assert.isTrue(compression.repeatedSignatures > 0, "the two identically named tests repeat a signature");
            assert.isTrue(compression.topPatterns.some((pattern) => pattern.maxRunLength >= 2), "the nested suites with one name start back to back");
            assert.isTrue(compression.compressionRatio > 0 && compression.compressionRatio <= 1);

            assert.isObject(midRun, "metrics can be read while the run is in progress");
            assert.isUndefined(midRun.runDuration, "the run had not ended yet");
            assert.isTrue(midRun.criticalPathDuration >= 0, "the critical path is derived from the trace so far");
            assert.isTrue(typeof metrics.runDuration === "number");
            assert.equal(metrics.criticalPathDuration, metrics.runDuration, "once the run has ended the critical path is its duration");
        });

        it("should stop tracing and sampling once the limits are reached and count what was dropped", async () => {
            const root = build(() => {
                selfDescribe("many", () => {
                    selfBeforeEach(() => {});
                    selfBeforeEach(() => {});
                    selfAfterEach(() => {});
                    selfAfterEach(() => {});
                    for (let lp = 0; lp < 2600; lp++) {
                        selfIt("test " + lp, () => {});
                    }
                });
            });

            const runner = createTestRunner(root, undefined, { metrics: true });
            await runner.run();
            const metrics = runner.getMetrics();

            assert.equal(metrics.counts.tests, 2600);
            assert.equal(metrics.counts.hooks, 2600 * 4);
            assert.equal(metrics.trace.length, 10000, "the trace is capped");
            assert.isTrue(metrics.droppedTraceEvents > 0, "events beyond the cap are counted, not stored");
            assert.equal(metrics.slowestExecutions.byDuration.length, 10, "the slowest executions are a top list, not every sample");
        });

        it("should report an unknown execution mode when nothing ran", async () => {
            const root = build(() => {
                selfDescribe("empty", () => {});
            });

            const runner = createTestRunner(root, undefined, { metrics: true });
            await runner.run();

            assert.equal(runner.getMetrics().executionMode, "unknown");
            assert.equal(runner.getMetrics().counts.tests, 0);
        });

        it("should rank timeout hotspots by how often they timed out", async () => {
            const root = build(() => {
                selfDescribe("slow", () => {
                    selfIt("hangs once", function (this: ITestContext) {
                        this.timeout(5);
                        return createPromise<void>(() => {
                            // never settles
                        });
                    });
                    selfIt("hangs twice", function (this: ITestContext) {
                        this.timeout(5);
                        this.retries(1);
                        return createPromise<void>(() => {
                            // never settles
                        });
                    });
                });
            });

            const runner = createTestRunner(root, undefined, { metrics: true });
            await runner.run();
            const diagnostics = runner.getMetrics().timeoutDiagnostics;

            assert.equal(diagnostics.totalTimeouts, 3);
            assert.equal(diagnostics.hotspots.length, 2);
            assert.equal(diagnostics.hotspots[0].name, "hangs twice", "the hotspot with the most timeouts comes first");
            assert.equal(diagnostics.hotspots[0].timedOut, 2);
            assert.equal(diagnostics.hotspots[1].timedOut, 1);
        });
    });

    describe("timeouts, slow thresholds and retries recorded on the test", () => {
        it("should use the values the suite definition recorded on each test", async () => {
            let seen: { timeout: number; slow: number; retries: number } = null;
            let attempts = 0;
            const root = build(() => {
                selfDescribe("configured", function () {
                    this.timeout(400);
                    this.slow(3);
                    this.retries(1);
                    selfIt("reads them", function (this: ITestContext) {
                        attempts++;
                        seen = { timeout: this.timeout(), slow: this.slow(), retries: this.retries() };
                        if (attempts === 1) {
                            throw new Error("first attempt");
                        }
                    });
                });
            });

            const test = root.suites[0].tests[0];
            assert.equal(test.timeout, 400);
            assert.equal(test.slow, 3);
            assert.equal(test.retries, 1);

            const runner = createTestRunner(root);
            await runner.run();

            assert.deepEqual(seen, { timeout: 400, slow: 3, retries: 1 });
            assert.equal(attempts, 2, "the recorded retries allow a second attempt");
            assert.equal(runner.getTestResult(test).status, TestStatus.Passed);
            assert.equal(runner.getTestResult(test).retries, 1);
        });

        it("should mark the suite timed out when its afterAll hook exceeds the timeout", async () => {
            const root = build(() => {
                selfDescribe("suite", function () {
                    this.timeout(10);
                    selfAfter("slow teardown", () => createPromise<void>(() => {
                        // never settles
                    }));
                    selfIt("passes", () => {});
                });
            });

            const runner = createTestRunner(root);
            await runner.run();

            const suiteResult = runner.getSuiteResult(root.suites[0]);
            assert.isTrue(suiteResult.timedOut);
            assert.equal(runner.getResults().passed, 1, "the tests had already passed");
            assert.equal(runner.getResults().hookFailures.length, 1);
            assert.equal(runner.getResults().hookFailures[0].name, "slow teardown");
        });
    });

    describe("hook sequencing", () => {
        it("should not run the hooks after one that failed", async () => {
            const calls: string[] = [];
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfBeforeEach("first", () => {
                        calls.push("first");
                        throw new Error("first failed");
                    });
                    selfBeforeEach("second", () => {
                        calls.push("second");
                    });
                    selfIt("test", () => {
                        calls.push("test");
                    });
                });
            });

            const runner = createTestRunner(root);
            await runner.run();

            assert.deepEqual(calls, ["first"]);
            assert.equal(runner.getTestResult(root.suites[0].tests[0]).status, TestStatus.Failed);
        });

        it("should ignore a hook registration without a function", async () => {
            let ran = false;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("test", () => {
                        ran = true;
                    });
                });
            });
            root.suites[0].beforeEachHooks.push({ name: "no function" } as any);
            root.suites[0].beforeEachHooks.push(null as any);

            const runner = createTestRunner(root);
            await runner.run();

            assert.isTrue(ran);
            assert.equal(runner.getResults().passed, 1);
        });
    });

    describe("listener faults", () => {
        it("should reject the run when a listener throws at the start of a suite, after reporting the run end", async () => {
            let runEnded = false;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("never runs", () => {});
                });
            });

            const runner = createTestRunner(root);
            runner.addListener({
                onStart: (event: ListenerEvent) => {
                    if (event === eListenerEvent.Suite) {
                        throw new Error("suite listener fault");
                    }
                },
                onDone: (event: ListenerEvent) => {
                    if (event === eListenerEvent.Run) {
                        runEnded = true;
                    }
                }
            });

            let rejected: any = null;
            try {
                await runner.run();
            } catch (e) {
                rejected = e;
            }

            assert.isNotNull(rejected, "a fault in the runner's own notifications is a run failure");
            assert.equal(rejected.message, "suite listener fault");
            assert.isTrue(runEnded, "the run is still reported as ended");
            assert.equal(runner.getResults().passed, 0);
        });

        /**
         * How a run settles, or "waiting" when it has not within a second, as one that never does
         */
        function settled(runner: ITestRunner): Promise<any> {
            return Promise.race([ runner.run().then(() => "resolved", (e) => e) as any, wait(1000).then(() => "waiting") ]);
        }

        /**
         * A runner of one test, that passes, with a listener that throws as the run ends
         */
        function endFault(test: () => any, theError: any, onStart?: (event: ListenerEvent) => void): ITestRunner {
            const runner = createTestRunner(build(() => {
                selfDescribe("suite", () => {
                    selfIt("runs", test);
                });
            }));

            runner.addListener({
                onStart: onStart as any,
                onDone: (event: ListenerEvent) => {
                    if (event === eListenerEvent.Run) {
                        throw theError;
                    }
                }
            });

            return runner;
        }

        it("should reject the run when a listener throws as it ends, rather than never settle, however its tests ran", async () => {
            const fault = new Error("could not write the results");
            const tests: any[] = [ () => {}, () => wait(1) ];

            for (let lp = 0; lp < tests.length; lp++) {
                const runner = endFault(tests[lp], fault);

                assert.strictEqual(await settled(runner), fault);
                assert.equal(runner.getResults().passed, 1, "the results are still there to report");
            }
        });

        it("should say what a listener threw as the run ended when it is no error", async () => {
            const result = await settled(endFault(() => {}, undefined));

            assert.equal(result.message, "A listener threw undefined, rather than an Error");
        });

        it("should reject with what stopped the run, rather than what a listener then threw as it ended", async () => {
            const stopped = new Error("suite listener fault");
            const result = await settled(endFault(() => {}, new Error("could not write the results"), (event) => {
                if (event === eListenerEvent.Suite) {
                    throw stopped;
                }
            }));

            assert.strictEqual(result, stopped);
        });

        it("should reject the run when a listener throws at the start of a suite reached asynchronously", async () => {
            const executed: string[] = [];
            const root = build(() => {
                selfDescribe("first", () => {
                    selfIt("async passes", () => wait(2).then(() => {
                        executed.push("first");
                    }));
                });
                selfDescribe("second", () => {
                    selfIt("never runs", () => {
                        executed.push("second");
                    });
                });
            });

            const runner = createTestRunner(root);
            runner.addListener({
                onStart: (event: ListenerEvent, lazy: ICachedValue<IListenerContext>) => {
                    if (event === eListenerEvent.Suite && lazy.v.suite.description === "second") {
                        throw new Error("second suite listener fault");
                    }
                }
            });

            let rejected: any = null;
            try {
                await runner.run();
            } catch (e) {
                rejected = e;
            }

            assert.deepEqual(executed, ["first"]);
            assert.isNotNull(rejected);
            assert.equal(rejected.message, "second suite listener fault");
            assert.equal(runner.getResults().passed, 1, "what ran before the fault is still summarised");
        });

        it("should reject the run when a listener throws at the start of a test reached asynchronously", async () => {
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("async passes", () => wait(2));
                    selfIt("faulted", () => {});
                });
            });

            const runner = createTestRunner(root);
            runner.addListener({
                onStart: (event: ListenerEvent, lazy: ICachedValue<IListenerContext>) => {
                    if (event === eListenerEvent.Test && lazy.v.test.description === "faulted") {
                        throw new Error("async test listener fault");
                    }
                }
            });

            let rejected: any = null;
            try {
                await runner.run();
            } catch (e) {
                rejected = e;
            }

            assert.isNotNull(rejected);
            assert.equal(rejected.message, "async test listener fault");
            assert.equal(runner.getTestResult(root.suites[0].tests[0]).status, TestStatus.Passed);
        });

        it("should reject the run when a listener throws at the end of an asynchronous test", async () => {
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("async passes", () => wait(2));
                    selfIt("never runs", () => {});
                });
            });

            const runner = createTestRunner(root);
            runner.addListener({
                onDone: (event: ListenerEvent, lazy: ICachedValue<IListenerContext>) => {
                    if (event === eListenerEvent.Test && lazy.v.test.description === "async passes") {
                        throw new Error("test end listener fault");
                    }
                }
            });

            let rejected: any = null;
            try {
                await runner.run();
            } catch (e) {
                rejected = e;
            }

            assert.isNotNull(rejected);
            assert.equal(rejected.message, "test end listener fault");
            assert.equal(runner.getTestResult(root.suites[0].tests[1]).status, TestStatus.Pending, "the run stopped before the next test");
        });

        it("should reject the run when a listener throws at the start of a test", async () => {
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("never runs", () => {});
                });
            });

            const runner = createTestRunner(root);
            runner.addListener({
                onStart: (event: ListenerEvent) => {
                    if (event === eListenerEvent.Test) {
                        throw new Error("test listener fault");
                    }
                }
            });

            let rejected: any = null;
            try {
                await runner.run();
            } catch (e) {
                rejected = e;
            }

            assert.isNotNull(rejected);
            assert.equal(rejected.message, "test listener fault");
        });
    });

    describe("run level listener answers", () => {
        it("should run nothing when a listener skips the run", async () => {
            let executed = 0;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("a", () => {
                        executed++;
                    });
                    selfIt("b", () => {
                        executed++;
                    });
                });
            });

            const runner = createTestRunner(root);
            const listener = answering("start", eListenerEvent.Run, eListenerAction.Skip, "skip the run");
            runner.addListener(listener);
            await runner.run();

            assert.equal(executed, 0);
            assert.isTrue(listener.events.indexOf("done:" + eListenerEvent.Run) >= 0, "the run is still reported as ended");
            const results = runner.getResults();
            assert.equal(results.total, 2);
            assert.equal(results.passed, 0);
            assert.equal(results.pending, 2, "the tests never reached a verdict");
            assert.isTrue(results.end >= results.start);
        });

        it("should run nothing when a listener aborts the run", async () => {
            let executed = 0;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("a", () => {
                        executed++;
                    });
                });
            });

            const runner = createTestRunner(root);
            runner.addListener(answering("start", eListenerEvent.Run, eListenerAction.Abort, "abort the run"));
            await runner.run();

            assert.equal(executed, 0);
            assert.equal(runner.getResults().passed, 0);
        });
    });

    describe("hook level listener answers", () => {
        function hookNamed(name: string) {
            return (ctx: IListenerContext) => !!ctx.hook && ctx.hook.name === name;
        }

        it("should skip a hook the listener skips and still run the test", async () => {
            let hookRan = false;
            let testRan = false;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfBeforeEach("skip me", () => {
                        hookRan = true;
                    });
                    selfIt("test", () => {
                        testRan = true;
                    });
                });
            });

            const runner = createTestRunner(root);
            runner.addListener(answering("start", eListenerEvent.Hook, eListenerAction.Skip, undefined, hookNamed("skip me")));
            await runner.run();

            assert.isFalse(hookRan, "the skipped hook never runs");
            assert.isTrue(testRan, "the test is unaffected");
            assert.equal(runner.getResults().passed, 1);
        });

        it("should abort the test when the listener aborts a beforeEach hook, skipping what follows", async () => {
            let hookRan = false;
            let executed: string[] = [];
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfBeforeEach("abort me", () => {
                        hookRan = true;
                    });
                    selfIt("first", () => {
                        executed.push("first");
                    });
                    selfIt("second", () => {
                        executed.push("second");
                    });
                });
            });

            const runner = createTestRunner(root);
            runner.addListener(answering("start", eListenerEvent.Hook, eListenerAction.Abort, "hook aborted", hookNamed("abort me")));
            await runner.run();

            assert.isFalse(hookRan);
            assert.deepEqual(executed, [], "neither test body runs");
            const first = runner.getTestResult(root.suites[0].tests[0]);
            assert.equal(first.status, TestStatus.Aborted);
            assert.isTrue(first.aborted);
            assert.ok(first.error instanceof AbortError);
            assert.equal(first.error.message, "hook aborted");
            const second = runner.getTestResult(root.suites[0].tests[1]);
            assert.equal(second.status, TestStatus.Skipped, "the remaining test is reported as never run");
            assert.isTrue(second.aborted);
            assert.equal(runner.getResults().failed, 1);
        });

        it("should skip the test when a listener throws a SkipError for its beforeEach hook", async () => {
            let testRan = false;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfBeforeEach("throws skip", () => {});
                    selfIt("test", () => {
                        testRan = true;
                    });
                });
            });

            const runner = createTestRunner(root);
            runner.addListener({
                onStart: (event: ListenerEvent, lazy: ICachedValue<IListenerContext>) => {
                    if (event === eListenerEvent.Hook && lazy.v.hook && lazy.v.hook.name === "throws skip") {
                        throw new SkipError("listener skipped the hook");
                    }
                }
            });
            await runner.run();

            assert.isFalse(testRan);
            const result = runner.getTestResult(root.suites[0].tests[0]);
            assert.equal(result.status, TestStatus.Skipped);
            assert.equal(runner.getResults().skipped, 1);
        });

        it("should fail the test when a listener throws for its beforeEach hook", async () => {
            let testRan = false;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfBeforeEach("throws", () => {});
                    selfIt("test", () => {
                        testRan = true;
                    });
                });
            });

            const runner = createTestRunner(root);
            runner.addListener({
                onStart: (event: ListenerEvent, lazy: ICachedValue<IListenerContext>) => {
                    if (event === eListenerEvent.Hook && lazy.v.hook && lazy.v.hook.name === "throws") {
                        throw new Error("listener exploded");
                    }
                }
            });
            await runner.run();

            assert.isFalse(testRan);
            const result = runner.getTestResult(root.suites[0].tests[0]);
            assert.equal(result.status, TestStatus.Failed);
            assert.equal(result.error.message, "listener exploded");
        });

        it("should list a listener's throw for a beforeAll hook with the hooks that failed, as no test has it", async () => {
            const whens: string[] = [ "start", "end" ];

            for (let lp = 0; lp < whens.length; lp++) {
                const ran: string[] = [];
                const root = build(() => {
                    selfDescribe("one", () => {
                        selfBefore("set up", () => {
                            ran.push("before");
                        });
                        selfIt("not run", () => {
                            ran.push("one");
                        });
                    });
                    selfDescribe("two", () => {
                        selfIt("run", () => {
                            ran.push("two");
                        });
                    });
                });

                const runner = createTestRunner(root);
                const explode = (event: ListenerEvent) => {
                    if (event === eListenerEvent.Hook) {
                        throw new Error("listener exploded");
                    }
                };
                runner.addListener(whens[lp] === "start" ? { onStart: explode } : { onDone: explode });
                await runner.run();

                const results = runner.getResults();
                assert.deepEqual(ran, whens[lp] === "start" ? [ "two" ] : [ "before", "two" ]);
                assert.equal(results.skipped, 1, "the test it was to set up for");
                assert.equal(results.passed, 1);
                assert.equal(results.hookFailures.length, 1, "or nothing would say why that one did not run");
                assert.equal(results.hookFailures[0].message, "listener exploded");
                assert.equal(results.hookFailures[0].name, "set up");
                assert.equal(results.hookFailures[0].group, "beforeAll");
                assert.equal(results.hookFailures[0].suite, "root > one");
            }
        });

        it("should abort when the listener aborts at the end of a hook", async () => {
            let testRan = false;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfBeforeEach("abort at end", () => {});
                    selfIt("test", () => {
                        testRan = true;
                    });
                });
            });

            const runner = createTestRunner(root);
            runner.addListener(answering("done", eListenerEvent.Hook, eListenerAction.Abort, "aborted at hook end", hookNamed("abort at end")));
            await runner.run();

            assert.isFalse(testRan);
            const result = runner.getTestResult(root.suites[0].tests[0]);
            assert.equal(result.status, TestStatus.Aborted);
            assert.equal(result.error.message, "aborted at hook end");
        });

        it("should fail the test when a listener throws at the end of its hook", async () => {
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfBeforeEach("throws at end", () => {});
                    selfIt("test", () => {});
                });
            });

            const runner = createTestRunner(root);
            runner.addListener({
                onDone: (event: ListenerEvent, lazy: ICachedValue<IListenerContext>) => {
                    if (event === eListenerEvent.Hook && lazy.v.hook && lazy.v.hook.name === "throws at end") {
                        throw new Error("end listener exploded");
                    }
                }
            });
            await runner.run();

            const result = runner.getTestResult(root.suites[0].tests[0]);
            assert.equal(result.status, TestStatus.Failed);
            assert.equal(result.error.message, "end listener exploded");
        });

        it("should mark the suite aborted when the listener aborts its afterAll hook and report later siblings as unrun", async () => {
            let laterRan = false;
            const root = build(() => {
                selfDescribe("first", () => {
                    selfAfter("teardown", () => {});
                    selfIt("passes", () => {});
                });
                selfDescribe("second", () => {
                    selfIt("never runs", () => {
                        laterRan = true;
                    });
                });
            });

            const runner = createTestRunner(root);
            runner.addListener(answering("done", eListenerEvent.Hook, eListenerAction.Abort, "teardown aborted", hookNamed("teardown")));
            await runner.run();

            const first = runner.getSuiteResult(root.suites[0]);
            assert.isTrue(first.aborted);
            assert.equal(first.reason, "teardown aborted");
            assert.isFalse(laterRan);
            const second = runner.getSuiteResult(root.suites[1]);
            assert.isTrue(second.aborted, "the sibling that never got to run is reported as aborted");
            const laterTest = runner.getTestResult(root.suites[1].tests[0]);
            assert.equal(laterTest.status, TestStatus.Skipped);
            assert.isTrue(laterTest.aborted);
            assert.equal(runner.getResults().passed, 1);
        });
    });

    describe("hooks that skip, fail or time out", () => {
        it("should skip the whole suite when a beforeAll hook calls this.skip() and still run afterAll", async () => {
            let executed = 0;
            let afterRan = false;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfBefore(function (this: ITestContext) {
                        this.skip();
                    });
                    selfAfter(() => {
                        afterRan = true;
                    });
                    selfIt("a", () => {
                        executed++;
                    });
                    selfIt("b", () => {
                        executed++;
                    });
                });
            });

            const runner = createTestRunner(root);
            const listener = answering("start", eListenerEvent.Run, eListenerAction.Continue);
            runner.addListener(listener);
            await runner.run();

            assert.equal(executed, 0);
            assert.isTrue(afterRan, "afterAll still runs for a skipped suite");
            const suiteResult = runner.getSuiteResult(root.suites[0]);
            assert.isTrue(suiteResult.skipped);
            assert.isTrue(suiteResult.duration >= 0);
            assert.equal(runner.getResults().skipped, 2);
            assert.equal(listener.events.filter((event) => event === "done:" + eListenerEvent.Test).length, 2, "every test is still reported");
            assert.equal(listener.events.filter((event) => event === "done:" + eListenerEvent.Suite).length, 1, "the suite is closed");
            assert.isUndefined(runner.getResults().hookFailures, "a skip is not a hook failure");
        });

        it("should mark the suite timed out when a beforeAll hook exceeds the suite timeout", async () => {
            let executed = 0;
            const root = build(() => {
                selfDescribe("suite", function () {
                    this.timeout(10);
                    selfBefore("slow setup", () => createPromise<void>(() => {
                        // never settles
                    }));
                    selfIt("a", () => {
                        executed++;
                    });
                });
                selfDescribe("sibling", () => {
                    selfIt("still runs", () => {
                        executed++;
                    });
                });
            });

            const runner = createTestRunner(root);
            await runner.run();

            assert.equal(executed, 1, "the sibling suite is unaffected");
            const suiteResult = runner.getSuiteResult(root.suites[0]);
            assert.isTrue(suiteResult.timedOut);
            assert.isFalse(!!suiteResult.aborted);
            const results = runner.getResults();
            assert.equal(results.skipped, 1);
            assert.equal(results.passed, 1);
            assert.equal(results.hookFailures.length, 1);
            assert.equal(results.hookFailures[0].name, "slow setup");
            assert.isTrue(results.hookFailures[0].timedOut);
        });

        it("should skip the test when a beforeEach hook calls this.skip()", async () => {
            let testRan = false;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfBeforeEach(function (this: ITestContext) {
                        this.skip();
                    });
                    selfIt("test", () => {
                        testRan = true;
                    });
                });
            });

            const runner = createTestRunner(root);
            await runner.run();

            assert.isFalse(testRan);
            const result = runner.getTestResult(root.suites[0].tests[0]);
            assert.equal(result.status, TestStatus.Skipped);
            assert.ok(result.error instanceof SkipError);
        });

        it("should run the afterEach hooks of the suite whose beforeEach skipped and of those around it, as Mocha does", async () => {
            const calls: string[] = [];
            const root = build(() => {
                selfDescribe("outer", () => {
                    selfBeforeEach(() => {
                        calls.push("outer beforeEach");
                    });
                    selfAfterEach(() => {
                        calls.push("outer afterEach");
                    });
                    selfDescribe("skips", () => {
                        selfBeforeEach(function (this: ITestContext) {
                            calls.push("skipping beforeEach");
                            this.skip();
                        });
                        selfBeforeEach(() => {
                            calls.push("the next beforeEach");
                        });
                        selfAfterEach(() => {
                            calls.push("skipping suite's afterEach");
                        });
                        selfDescribe("inner", () => {
                            selfBeforeEach(() => {
                                calls.push("inner beforeEach");
                            });
                            selfAfterEach(() => {
                                calls.push("inner afterEach");
                            });
                            selfIt("test", () => {
                                calls.push("test");
                            });
                        });
                    });
                });
            });

            const runner = createTestRunner(root);
            await runner.run();

            assert.deepEqual(calls, ["outer beforeEach", "skipping beforeEach", "skipping suite's afterEach", "outer afterEach"], "the inner suite set nothing up to undo");
            assert.equal(runner.getTestResult(root.suites[0].suites[0].suites[0].tests[0]).status, TestStatus.Skipped);
            assert.equal(runner.getResults().skipped, 1);
        });

        it("should keep a test its beforeEach skipped as skipped when an afterEach then fails, and list the hook's failure", async () => {
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfBeforeEach(function (this: ITestContext) {
                        this.skip();
                    });
                    selfAfterEach("broken teardown", () => {
                        throw new Error("teardown failed");
                    });
                    selfIt("test", () => {});
                });
            });

            const runner = createTestRunner(root);
            await runner.run();

            const results = runner.getResults();
            assert.equal(runner.getTestResult(root.suites[0].tests[0]).status, TestStatus.Skipped);
            assert.equal(results.failed, 0);
            assert.equal(results.hookFailures.length, 1);
            assert.equal(results.hookFailures[0].message, "teardown failed");
        });

        it("should fail a passing test when its afterEach hook fails", async () => {
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfAfterEach("broken teardown", () => {
                        throw new Error("teardown failed");
                    });
                    selfIt("passes", () => {});
                });
            });

            const runner = createTestRunner(root);
            await runner.run();

            const result = runner.getTestResult(root.suites[0].tests[0]);
            assert.equal(result.status, TestStatus.Failed);
            assert.equal(result.error.message, "teardown failed");
            assert.equal(runner.getResults().hookFailures.length, 1);
            assert.equal(runner.getResults().hookFailures[0].test, "passes");
        });

        it("should skip a passing test when its afterEach hook calls this.skip()", async () => {
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfAfterEach(function (this: ITestContext) {
                        this.skip();
                    });
                    selfIt("passes", () => {});
                });
            });

            const runner = createTestRunner(root);
            await runner.run();

            const result = runner.getTestResult(root.suites[0].tests[0]);
            assert.equal(result.status, TestStatus.Skipped);
        });
    });

    describe("test level abort", () => {
        it("should stop the remaining tests of the suite and report them, honouring an active filter", async () => {
            const executed: string[] = [];
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("alpha", () => {
                        executed.push("alpha");
                    });
                    selfIt("beta", () => {
                        executed.push("beta");
                    });
                    selfIt("charlie", () => {
                        executed.push("charlie");
                    });
                    selfDescribe("child", () => {
                        selfIt("delta", () => {
                            executed.push("delta");
                        });
                    });
                });
            });

            const runner = createTestRunner(root);
            runner.addFilter(createTestNameFilter(["alpha", "charlie", "delta"]));
            const listener = answering("done", eListenerEvent.Test, eListenerAction.Abort, "alpha aborted", (ctx) => !!ctx.test && ctx.test.description === "alpha");
            runner.addListener(listener);
            await runner.run();

            assert.deepEqual(executed, ["alpha"]);
            const tests = root.suites[0].tests;
            assert.equal(runner.getTestResult(tests[0]).status, TestStatus.Aborted);
            assert.isUndefined(runner.getTestResult(tests[1]), "the filtered out test is neither run nor reported, so it has no result");
            assert.equal(runner.getTestResult(tests[2]).status, TestStatus.Skipped);
            assert.isTrue(runner.getTestResult(tests[2]).aborted);
            assert.equal(runner.getTestResult(tests[2]).reason, "alpha aborted");
            assert.equal(runner.getTestResult(root.suites[0].suites[0].tests[0]).status, TestStatus.Skipped, "child suites are reported as unrun too");
            assert.equal(listener.events.filter((event) => event === "done:" + eListenerEvent.Test).length, 3, "alpha, charlie and delta are reported, beta is not part of the run");
            const results = runner.getResults();
            assert.equal(results.total, 3);
            assert.equal(results.failed, 1);
            assert.equal(results.skipped, 2);
        });
    });

    describe("abort from the test end event", () => {
        it("should count the test as aborted, not as the pass it reported", async () => {
            let reportedStatus: string = null;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("passes then is aborted", () => {});
                    selfIt("never runs", () => {});
                });
            });

            const runner = createTestRunner(root, undefined, { metrics: true });
            runner.addListener({
                onDone: (event: ListenerEvent, lazy: ICachedValue<IListenerContext>): INotifyResult | void => {
                    if (event === eListenerEvent.Test && lazy.v.test.description === "passes then is aborted") {
                        reportedStatus = lazy.v.end.status;
                        return { action: eListenerAction.Abort, reason: "aborted at the end" };
                    }
                }
            });
            await runner.run();

            assert.equal(reportedStatus, TestStatus.Passed, "the end event carries the status the test finished with");
            const result = runner.getTestResult(root.suites[0].tests[0]);
            assert.equal(result.status, TestStatus.Aborted);
            assert.equal(result.reason, "aborted at the end");
            assert.ok(result.error instanceof AbortError, "a test that had no error is given one that says why the run stopped");
            assert.equal(result.error.message, "aborted at the end");

            const counts = runner.getMetrics().counts;
            assert.equal(counts.passed, 0, "the aborted test is not counted as passed");
            assert.equal(counts.aborted, 1);
            assert.equal(counts.failed, 1);
            assert.equal(counts.skipped, 1, "the test that never ran is reported as skipped");
            assert.equal(runner.getResults().failed, 1);
            assert.equal(runner.getResults().passed, 0);
        });

        /**
         * Runs `body` as the first of two tests, with a listener that aborts from the end event of a
         * failed or aborted test, as `--bail`'s does, and resolves with what it was shown and left.
         */
        async function abortAtFailure(body: () => void) {
            let shownError: Error = null;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("stops the run", body);
                    selfIt("never runs", () => {});
                });
            });

            const runner = createTestRunner(root);
            runner.addListener({
                onDone: (event: ListenerEvent, lazy: ICachedValue<IListenerContext>): INotifyResult | void => {
                    const ctx = lazy.v;
                    if (event === eListenerEvent.Test && ctx.end && (ctx.end.status === "failed" || ctx.end.status === "aborted")) {
                        shownError = ctx.end.error;
                        return { action: eListenerAction.Abort, reason: "Bail: first test failure" };
                    }
                }
            });
            await runner.run();

            return {
                shownError: shownError,
                result: runner.getTestResult(root.suites[0].tests[0]),
                unrun: runner.getTestResult(root.suites[0].tests[1])
            };
        }

        it("should keep the error a failing test ended with, rather than replace it with the abort's", async () => {
            const outcome = await abortAtFailure(() => {
                assert.equal(1, 2, "the real failure");
            });

            assert.ok(outcome.shownError, "the end event carries the test's failure");
            assert.strictEqual(outcome.result.error, outcome.shownError, "the result keeps the error the listeners were shown");
            assert.isFalse(outcome.result.error instanceof AbortError);
            assert.includes(outcome.result.error.message, "the real failure");
            assert.equal(outcome.result.status, TestStatus.Aborted, "the test is still the one the run was aborted at");
            assert.isTrue(outcome.result.aborted);
            assert.equal(outcome.result.reason, "Bail: first test failure", "the reason says why the run stopped");
            assert.equal(outcome.unrun.status, TestStatus.Skipped);
            assert.equal(outcome.unrun.reason, "Bail: first test failure");
        });

        it("should keep the AbortError a test threw itself, with its own message", async () => {
            const thrown = new AbortError("stopped by the test");
            const outcome = await abortAtFailure(() => {
                throw thrown;
            });

            assert.strictEqual(outcome.shownError, thrown);
            assert.strictEqual(outcome.result.error, thrown, "the result keeps the test's own AbortError");
            assert.equal(outcome.result.status, TestStatus.Aborted);
            assert.equal(outcome.result.reason, "Bail: first test failure");
        });

        it("should stop the whole run, as --bail does, not only the suite of the test it was aborted at", async () => {
            const executed: string[] = [];
            let teardownRan = false;
            const root = build(() => {
                selfDescribe("first", () => {
                    selfAfter(() => {
                        teardownRan = true;
                    });
                    selfDescribe("inner", () => {
                        selfIt("fails", () => {
                            executed.push("fails");
                            assert.equal(1, 2, "the first failure");
                        });
                    });
                    selfDescribe("inner sibling", () => {
                        selfIt("inner sibling test", () => {
                            executed.push("inner sibling test");
                        });
                    });
                });
                // Each test file's suites sit beside one another in the root, as this one does
                selfDescribe("second", () => {
                    selfIt("second test", () => {
                        executed.push("second test");
                    });
                    selfDescribe("nested", () => {
                        selfIt("nested test", () => {
                            executed.push("nested test");
                        });
                    });
                });
            });

            const runner = createTestRunner(root);
            runner.addListener({
                onDone: (event: ListenerEvent, lazy: ICachedValue<IListenerContext>): INotifyResult | void => {
                    const ctx = lazy.v;
                    if (event === eListenerEvent.Test && ctx.end && ctx.end.status === "failed") {
                        return { action: eListenerAction.Abort, reason: "Bail: first test failure" };
                    }
                }
            });
            await runner.run();

            assert.deepEqual(executed, ["fails"], "no test after the failure runs, in its suite or any other");
            const unrun = [
                root.suites[0].suites[1].tests[0],
                root.suites[1].tests[0],
                root.suites[1].suites[0].tests[0]
            ];
            arrForEach(unrun, (test) => {
                const result = runner.getTestResult(test);
                assert.equal(result.status, TestStatus.Skipped, test.description + " is reported as never run");
                assert.isTrue(result.aborted);
                assert.equal(result.reason, "Bail: first test failure");
            });
            assert.isTrue(runner.getSuiteResult(root.suites[1]).aborted, "the suite after it never ran");
            assert.isTrue(teardownRan, "the afterAll of a suite the run was in still runs, as Mocha's --bail runs it");

            const results = runner.getResults();
            assert.equal(results.total, 4);
            assert.equal(results.failed, 1);
            assert.equal(results.skipped, 3);
            assert.equal(results.passed, 0);

            // The next run starts afresh
            executed.length = 0;
            await runner.run();
            assert.deepEqual(executed, ["fails"]);
        });

        it("should stop the whole run when a suite nested in another is aborted as it starts", async () => {
            const executed: string[] = [];
            const root = build(() => {
                selfDescribe("outer", () => {
                    selfDescribe("inner", () => {
                        selfIt("inner test", () => {
                            executed.push("inner test");
                        });
                    });
                    selfDescribe("inner sibling", () => {
                        selfIt("inner sibling test", () => {
                            executed.push("inner sibling test");
                        });
                    });
                });
                selfDescribe("later", () => {
                    selfIt("later test", () => {
                        executed.push("later test");
                    });
                });
            });

            const runner = createTestRunner(root);
            runner.addListener(answering("start", eListenerEvent.Suite, eListenerAction.Abort, "inner aborted", (ctx) => !!ctx.suite && ctx.suite.description === "inner"));
            await runner.run();

            assert.deepEqual(executed, []);
            const later = runner.getTestResult(root.suites[1].tests[0]);
            assert.equal(later.status, TestStatus.Skipped, "the suite after the one it was in is not run either");
            assert.isTrue(later.aborted);
            assert.equal(later.reason, "inner aborted");
            assert.equal(runner.getResults().skipped, 3);
        });
    });

    describe("filters", () => {
        function noTests(): ITestFilter {
            return { canRunTest: () => false };
        }

        it("should remove a filter through its handle, restoring the run when none are left", async () => {
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("a", () => {});
                    selfIt("b", () => {});
                });
            });

            const runner = createTestRunner(root);
            const onlyA = runner.addFilter(createTestNameFilter(["a"]));
            const none = runner.addFilter(noTests());

            await runner.run();
            assert.equal(runner.getResults().total, 0, "both filters apply");

            none.rm();
            none.rm();
            await runner.run();
            assert.equal(runner.getResults().total, 1, "only the name filter remains");
            assert.equal(runner.getResults().passed, 1);

            onlyA.rm();
            await runner.run();
            assert.equal(runner.getResults().total, 2, "with no filters left every test runs");
            assert.equal(runner.getResults().passed, 2);
        });

        it("should remove the first of several filters without disturbing the others", async () => {
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("a", () => {});
                    selfIt("b", () => {});
                });
            });

            const runner = createTestRunner(root);
            const first = runner.addFilter(noTests());
            runner.addFilter(createTestNameFilter(["b"]));

            first.rm();
            await runner.run();
            assert.equal(runner.getResults().total, 1);
            assert.equal(runner.getTestResult(root.suites[0].tests[1]).status, TestStatus.Passed);
        });
    });

    describe("reporters", () => {
        it("should notify an added reporter and stop once it is removed", async () => {
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("a", () => {});
                });
            });

            const runner = createTestRunner(root);
            const reporter = answering("start", eListenerEvent.Run, eListenerAction.Continue);
            runner.addReporter(reporter);
            await runner.run();
            assert.isTrue(reporter.events.length > 0);

            const seen = reporter.events.length;
            runner.removeReporter(reporter);
            await runner.run();
            assert.equal(reporter.events.length, seen, "a removed reporter hears nothing more");
        });
    });

    describe("test context", () => {
        it("should let a test change its slow threshold and report it on the test end event", async () => {
            let slowThreshold: number = null;
            let slow: boolean = null;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("sets slow", function (this: ITestContext) {
                        this.slow(1);
                        return wait(5);
                    });
                });
            });

            const runner = createTestRunner(root);
            runner.addListener({
                onDone: (event: ListenerEvent, lazy: ICachedValue<IListenerContext>) => {
                    if (event === eListenerEvent.Test) {
                        slowThreshold = lazy.v.end.slowThreshold;
                        slow = lazy.v.end.slow;
                    }
                }
            });
            await runner.run();

            assert.equal(slowThreshold, 1);
            assert.isTrue(slow, "a 5ms test is slow against a 1ms threshold");
            assert.equal(root.suites[0].tests[0].slow, 1, "the threshold is recorded on the test");
        });

        it("should share what a hook or a test sets between a suite's hooks and tests, and with its nested suites, as Mocha does", async () => {
            const seen: string[] = [];
            function see(where: string, self: ITestContext): void {
                seen.push(where + ": db=" + self.db + " each=" + self.each + " inner=" + self.inner);
            }

            const root = build(() => {
                selfDescribe("suite", () => {
                    selfBefore(function (this: ITestContext) {
                        this.db = "open";
                    });
                    selfBeforeEach(function (this: ITestContext) {
                        // Its own suite's context, whichever suite the test is in
                        this.each = (this.each || 0) + 1;
                    });
                    selfIt("one", async function (this: ITestContext) {
                        see("one", this);
                        await wait(1);
                        this.db = "changed";
                    });
                    selfIt("two", function (this: ITestContext) {
                        see("two", this);
                    });
                    selfDescribe("nested", () => {
                        selfBefore(function (this: ITestContext) {
                            see("nested before", this);
                            this.db = "nested's own";
                            this.inner = "yes";
                        });
                        selfIt("three", function (this: ITestContext) {
                            see("three", this);
                        });
                        selfAfterEach(function (this: ITestContext) {
                            see("nested afterEach", this);
                        });
                        selfAfter(function (this: ITestContext) {
                            see("nested after", this);
                        });
                    });
                    selfAfter(function (this: ITestContext) {
                        see("after", this);
                    });
                });
                selfDescribe("sibling", () => {
                    selfIt("four", function (this: ITestContext) {
                        see("four", this);
                    });
                });
            });

            const expected = [
                "one: db=open each=1 inner=undefined",
                "two: db=changed each=2 inner=undefined",
                "nested before: db=changed each=2 inner=undefined",
                "three: db=nested's own each=3 inner=yes",
                "nested afterEach: db=nested's own each=3 inner=yes",
                "nested after: db=nested's own each=3 inner=yes",
                "after: db=changed each=3 inner=undefined",
                "four: db=undefined each=undefined inner=undefined"
            ];

            const runner = createTestRunner(root);
            await runner.run();
            assert.deepEqual(seen, expected);
            assert.equal(runner.getResults().passed, 4);

            // A rerun, as --watch makes, starts with nothing set
            seen.length = 0;
            await runner.run();
            assert.deepEqual(seen, expected);
        });

        it("should keep the timeout, slow threshold and retries of each test and hook its own, and currentTest to a test's", async () => {
            const seen: any[] = [];
            const names: any[] = [];
            let attempts = 0;
            function see(self: ITestContext): void {
                seen.push([self.timeout(), self.slow(), self.retries()]);
                names.push(self.currentTest && self.currentTest.description);
            }

            const root = build(() => {
                selfDescribe("suite", () => {
                    selfBefore(function (this: ITestContext) {
                        see(this);
                        assert.strictEqual(this.timeout(150).slow(160).retries(7), this, "chained from the same object");
                        see(this);
                    });
                    selfIt("one", function (this: ITestContext) {
                        see(this);
                        this.timeout(250).slow(260).retries(2);
                        see(this);
                        attempts++;
                        assert.equal(attempts, 3, "passes at its second retry");
                    });
                    selfIt("two", function (this: ITestContext) {
                        see(this);
                    });
                    selfAfter(function (this: ITestContext) {
                        see(this);
                    });
                });
            });

            const runner = createTestRunner(root);
            await runner.run();

            const results = runner.getResults();
            assert.equal(results.passed, 2);
            assert.isUndefined(results.hookFailures);
            assert.equal(attempts, 3);

            // The slow threshold is kept on the test it was set for, so its retries start with it
            const defaults = [2000, 75, 0];
            const slower = [2000, 260, 0];
            const changed = [250, 260, 2];
            assert.deepEqual(seen, [defaults, [150, 160, 7], defaults, changed, slower, changed, slower, changed, defaults, defaults]);
            assert.deepEqual(names, [undefined, undefined, "one", "one", "one", "one", "one", "one", "two", undefined]);
        });

        it("should keep what a hook or a test sets with timeout and slow its own, as Mocha does, and start each with the suite's", async () => {
            const seen: any = {};
            function see(self: ITestContext, name: string): void {
                (seen[name] || (seen[name] = [])).push([self.timeout(), self.slow()]);
            }

            /** Notes what it starts with, and then sets its own */
            function setter(name: string, ms: number): any {
                return function (this: ITestContext) {
                    see(this, name);
                    this.timeout(ms).slow(ms + 1);
                    see(this, name);
                };
            }

            const root = build(() => {
                selfDescribe("suite", function (this: any) {
                    this.timeout(700);
                    this.slow(70);

                    selfBefore(setter("before 1", 101));
                    selfBefore(setter("before 2", 102));
                    selfBeforeEach(setter("beforeEach 1", 103));
                    selfBeforeEach(setter("beforeEach 2", 104));
                    selfIt("one", setter("test", 105));
                    selfAfterEach(setter("afterEach 1", 106));
                    selfAfterEach(setter("afterEach 2", 107));
                    selfAfter(setter("after 1", 108));
                    selfAfter(setter("after 2", 109));
                });
            });

            const runner = createTestRunner(root);
            await runner.run();

            assert.equal(runner.getResults().passed, 1);
            const expected: any = {};
            arrForEach([ "before 1", "before 2", "beforeEach 1", "beforeEach 2", "test", "afterEach 1", "afterEach 2", "after 1", "after 2" ], (name, idx) => {
                expected[name] = [ [ 700, 70 ], [ 101 + idx, 102 + idx ] ];
            });
            assert.deepEqual(seen, expected);
            assert.equal(root.suites[0].tests[0].slow, 106, "the test's own, and not the afterEach hooks'");
        });

        it("should time what runs after a hook, or a test, that lifted its limit", async () => {
            const slowly = () => wait(60);
            const lifted = function (this: ITestContext) {
                this.timeout(0);
            };
            const root = build(() => {
                selfDescribe("by a beforeEach", function (this: any) {
                    this.timeout(10);
                    selfBeforeEach(lifted);
                    selfIt("too long", slowly);
                });
                selfDescribe("by the test", function (this: any) {
                    this.timeout(10);
                    selfIt("lifts it", lifted);
                    selfAfterEach("too long", slowly);
                });
            });

            const runner = createTestRunner(root);
            await runner.run();

            const first = runner.getTestResult(root.suites[0].tests[0]);
            assert.equal(first.status, TestStatus.Failed);
            assert.equal(first.error.message, "Timeout of 10ms exceeded");

            const results = runner.getResults();
            assert.equal(results.hookFailures.length, 1);
            assert.equal(results.hookFailures[0].name, "too long");
            assert.isTrue(results.hookFailures[0].timedOut);
        });

        it("should retry a test as many times as its beforeEach asked for", async () => {
            let attempts = 0;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfBeforeEach(function (this: ITestContext) {
                        this.retries(2);
                    });
                    selfIt("passes at its third", () => {
                        attempts++;
                        assert.equal(attempts, 3);
                    });
                });
            });

            const runner = createTestRunner(root);
            await runner.run();
            assert.equal(runner.getResults().passed, 1);
        });

        it("should refresh the timer when an asynchronous test re-applies its current timeout", async () => {
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("re-applies", function (this: ITestContext) {
                        const current = this.timeout();
                        return wait(5).then(() => {
                            this.timeout(current);
                            return wait(5);
                        });
                    });
                });
            });

            const runner = createTestRunner(root);
            await runner.run();
            assert.equal(runner.getTestResult(root.suites[0].tests[0]).status, TestStatus.Passed);
        });

        it("should restart the timer with the new budget when an asynchronous test raises its timeout", async () => {
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("extends", function (this: ITestContext) {
                        this.timeout(15);
                        return wait(5).then(() => {
                            this.timeout(200);
                            return wait(30);
                        });
                    });
                });
            });

            const runner = createTestRunner(root);
            await runner.run();
            assert.equal(runner.getTestResult(root.suites[0].tests[0]).status, TestStatus.Passed, "the raised timeout keeps the test alive");
        });

        it("should clone the runner's isolated host when a test opens a host scope", async () => {
            let cloned: any = null;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("opens a scope", () => {
                        withHost((host) => {
                            cloned = host;
                        });
                    });
                });
            });

            const runner = createTestRunner(root);
            await runner.run();

            assert.isObject(cloned);
            assert.isObject(cloned.notifyMgr, "the clone has its own notification manager");
            assert.isObject(cloned.opts.v, "and the cloned options");
            assert.equal(runner.getResults().passed, 1);
        });
    });

    describe("done callbacks", () => {
        it("should accept a done callback invoked synchronously", async () => {
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("calls done at once", function (done) {
                        done();
                    });
                    selfIt("fails through done at once", function (done) {
                        done(new Error("failed synchronously"));
                    });
                    selfIt("calls done later", function (done) {
                        scheduleTimeout(() => done(), 1);
                    });
                });
            });

            const runner = createTestRunner(root);
            await runner.run();

            const tests = root.suites[0].tests;
            assert.equal(runner.getTestResult(tests[0]).status, TestStatus.Passed);
            assert.equal(runner.getTestResult(tests[1]).status, TestStatus.Failed);
            assert.equal(runner.getTestResult(tests[1]).error.message, "failed synchronously");
            assert.equal(runner.getTestResult(tests[2]).status, TestStatus.Passed);
        });

        it("should end a function that takes done and returns a promise by done, or the promise's rejection, as Mocha does", async () => {
            const overspecified = "Resolution method is overspecified. Specify a callback *or* return a Promise; not both.";
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("fails late through done", async function (done) {
                        scheduleTimeout(() => done(new Error("late failure")), 5);
                    });
                    selfIt("rejects before done is called", async function (done) {
                        if (done) {
                            throw new Error("rejected first");
                        }
                    });
                    selfIt("calls done at once and returns a promise", async function (done) {
                        done();
                    });
                    selfIt("calls done later and returns a promise", async function (done) {
                        await wait(1);
                        done();
                    });
                    selfIt("throws after calling done", function (done) {
                        done();
                        throw new Error("thrown after done");
                    });
                    selfIt("fails through done at once and returns a promise", async function (done) {
                        done(new Error("failed at once"));
                    });
                    selfIt("calls done at once and returns a promise that rejects", function (done) {
                        done();
                        // Handled here, as a rejection nothing handles is the CLI's to report
                        const rejects = createPromise((_resolve, reject) => reject(new Error("after done")));
                        rejects.catch(() => {});

                        return rejects as any;
                    });
                });
            });

            const runner = createTestRunner(root);
            await runner.run();

            const tests = root.suites[0].tests;
            const late = runner.getTestResult(tests[0]);
            assert.equal(late.status, TestStatus.Failed, "the promise it returned at once did not pass it");
            assert.equal(late.error.message, "late failure");
            assert.equal(runner.getTestResult(tests[1]).status, TestStatus.Failed);
            assert.includes(runner.getTestResult(tests[1]).error.message, "rejected first");
            assert.equal(runner.getTestResult(tests[2]).status, TestStatus.Passed, "done() ended it before there was a promise to be overspecified by");
            assert.equal(runner.getTestResult(tests[3]).status, TestStatus.Failed);
            assert.equal(runner.getTestResult(tests[3]).error.message, overspecified);
            assert.equal(runner.getTestResult(tests[4]).status, TestStatus.Failed, "the throw comes after done(), and is not lost");
            assert.includes(runner.getTestResult(tests[4]).error.message, "thrown after done");
            assert.equal(runner.getTestResult(tests[5]).status, TestStatus.Failed);
            assert.equal(runner.getTestResult(tests[5]).error.message, "failed at once");
            assert.equal(runner.getTestResult(tests[6]).status, TestStatus.Passed);
        });

        it("should list each further call of done with the run's uncaught errors, after the test that made it", async () => {
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfIt("calls done twice", function (done) {
                        done();
                        done(new Error("second call"));
                    });
                    selfIt("calls done again later", function (done) {
                        done();
                        scheduleTimeout(() => done(), 1);
                    });
                    selfIt("is running when the late call comes", () => wait(20));
                });
            });

            const runner = createTestRunner(root);
            await runner.run();

            const tests = root.suites[0].tests;
            assert.equal(runner.getTestResult(tests[0]).status, TestStatus.Passed, "its first call ended it");
            assert.equal(runner.getTestResult(tests[2]).status, TestStatus.Passed, "the late call is not the running test's failure");

            const uncaught = runner.getResults().uncaughtErrors;
            assert.equal(uncaught.length, 2);
            assert.equal(uncaught[0].message, "done() called multiple times; in addition, done() received error: second call");
            assert.equal(uncaught[0].after, "suite > calls done twice");
            assert.includes(uncaught[0].stack, "done() called multiple times");
            assert.equal(uncaught[1].message, "done() called multiple times");
            assert.equal(uncaught[1].after, "suite > calls done again later");
        });
    });

    describe("hook chains", () => {
        it("should pick up a hook replaced while the suite is running", async () => {
            const calls: string[] = [];
            let suite: ITestSuite;
            const root = build(() => {
                selfDescribe("suite", () => {
                    selfBeforeEach("original", () => {
                        calls.push("original");
                    });
                    selfIt("first", () => {
                        suite.beforeEachHooks[0] = {
                            name: "replacement",
                            fn: () => {
                                calls.push("replacement");
                            }
                        };
                    });
                    selfIt("second", () => {});
                });
            });
            suite = root.suites[0];

            const runner = createTestRunner(root);
            await runner.run();

            assert.deepEqual(calls, ["original", "replacement"], "the second test runs the replaced hook");
            assert.equal(runner.getResults().passed, 2);
        });
    });
});
