/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { createPromise, doAwait } from "@nevware21/ts-async";
import { objKeys } from "@nevware21/ts-utils";
import { assert } from "../../../src/assert/assertClass";
import { ITestRunner } from "../../../src/interfaces/runner/ITestRunner";
import { afterAll as selfAfterAll } from "../../../src/suite/after";
import { afterEach as selfAfterEach } from "../../../src/suite/afterEach";
import { beforeAll as selfBeforeAll } from "../../../src/suite/before";
import { it as selfIt } from "../../../src/suite/it";
import { createTestRunner } from "../../../src/suite/runner";
import { createSuite, describe as selfDescribe, useSuite } from "../../../src/suite/suite";

interface IRun {
    runner: ITestRunner;
    ended: string[];
    errors: any[];
}

/** A runner for the tests `define` declares, which lists each test as it ends. */
function _create(define: () => void): IRun {
    const root = createSuite();
    useSuite(root, define);

    const run: IRun = { runner: createTestRunner(root), ended: [], errors: [] };
    run.runner.addListener({
        onDone: (_event: any, context: any) => {
            const ctx = context && context.v;
            if (ctx && ctx.test && !ctx.hook) {
                run.ended.push(ctx.test.description + ": " + ctx.end.status);
                if (ctx.end.error) {
                    run.errors.push(ctx.end.error);
                }
            }
        }
    });

    return run;
}

function _later(callback: () => void) {
    return createPromise<void>((resolve) => {
        setTimeout(() => {
            callback();
            resolve();
        }, 1);
    });
}

describe("errors nothing caught", () => {
    it("should fail the test that is running, at once, and run the rest", () => {
        const error = new Error("thrown by a timer");
        let told: boolean;

        const run = _create(() => {
            selfIt("waits for ever", () => {
                setTimeout(() => {
                    told = run.runner.uncaughtError(error);
                }, 1);

                return createPromise<void>(() => {
                    // Never settles: without the error it would time out
                });
            });
            selfIt("runs next", () => {});
        });

        return doAwait(run.runner.run(), () => {
            assert.isTrue(told);
            assert.deepEqual(run.ended, ["waits for ever: failed", "runs next: passed"]);
            assert.equal(run.errors[0], error, "it fails with the error itself");
            assert.isTrue(run.errors[0].uncaught, "marked as uncaught");
            assert.deepEqual(objKeys(error), [], "the mark is not one of its own enumerable properties");

            const results = run.runner.getResults();
            assert.equal(results.failed, 1);
            assert.equal(results.passed, 1);
            assert.isUndefined(results.uncaughtErrors, "a test failed with it, so the summary lists none");
        });
    });

    it("should keep the failure when the test settles later", () => {
        const run = _create(() => {
            selfIt("settles after it", () => {
                return _later(() => {
                    run.runner.uncaughtError(new Error("first"));
                });
            });
        });

        return doAwait(run.runner.run(), () => {
            assert.deepEqual(run.ended, ["settles after it: failed"]);
            assert.equal(run.errors[0].message, "first");
        });
    });

    it("should fail the hook that is running", () => {
        const run = _create(() => {
            selfDescribe("a suite", () => {
                selfAfterEach(() => {
                    return _later(() => {
                        assert.isTrue(run.runner.uncaughtError(new Error("in the hook")));
                    });
                });
                selfIt("a test", () => {});
            });
        });

        return doAwait(run.runner.run(), () => {
            const results = run.runner.getResults();
            assert.equal(results.hookFailures.length, 1);
            assert.equal(results.hookFailures[0].message, "in the hook");
            assert.isUndefined(results.uncaughtErrors);
        });
    });

    it("should list one that came when nothing was running, with what ran last", () => {
        const run = _create(() => {
            selfDescribe("outer", () => {
                selfDescribe("inner", () => {
                    selfIt("leaves a timer", () => {});
                });
            });
        });

        return doAwait(run.runner.run(), () => {
            assert.isFalse(run.runner.uncaughtError(new Error("late")));

            const results = run.runner.getResults();
            assert.equal(results.passed, 1);
            assert.equal(results.failed, 0);
            assert.equal(results.uncaughtErrors.length, 1);
            assert.equal(results.uncaughtErrors[0].message, "late");
            assert.includes(results.uncaughtErrors[0].stack, "late");
            assert.equal(results.uncaughtErrors[0].after, "outer > inner > leaves a timer");

            // The browser and worker targets post the summary to the page
            assert.deepEqual(JSON.parse(JSON.stringify(results.uncaughtErrors)), results.uncaughtErrors);
        });
    });

    it("should name a hook that ran last", () => {
        const run = _create(() => {
            selfDescribe("outer", () => {
                selfBeforeAll(() => {});
                selfIt("a test", () => {});
                selfAfterAll("tidy up", () => {});
            });
        });

        return doAwait(run.runner.run(), () => {
            run.runner.uncaughtError(new Error("late"));
            assert.equal(run.runner.getResults().uncaughtErrors[0].after, "the hook \"tidy up\" of outer");
        });
    });

    it("should keep those from before the first run, and start each later run with none", () => {
        const run = _create(() => {
            selfIt("a test", () => {});
        });

        assert.isFalse(run.runner.uncaughtError(new Error("as the files loaded")));

        let notified: any;
        run.runner.addListener({
            onDone: (_event: any, context: any) => {
                const ctx = context && context.v;
                if (ctx && !ctx.test && !ctx.hook && ctx.end && ctx.end.total !== undefined) {
                    notified = ctx.end.uncaughtErrors;
                }
            }
        });

        return doAwait(run.runner.run(), () => {
            const results = run.runner.getResults();
            assert.equal(results.uncaughtErrors.length, 1);
            assert.equal(results.uncaughtErrors[0].message, "as the files loaded");
            assert.isUndefined(results.uncaughtErrors[0].after);
            assert.deepEqual(notified, results.uncaughtErrors, "the Run end event lists them too");

            return doAwait(run.runner.run(), () => {
                assert.isUndefined(run.runner.getResults().uncaughtErrors);
            });
        });
    });

    it("should wrap a value that is no Error", () => {
        const run = _create(() => {
            selfIt("a test", () => {
                return _later(() => {
                    run.runner.uncaughtError("just text");
                });
            });
        });

        return doAwait(run.runner.run(), () => {
            assert.equal(run.errors[0].message, "just text was thrown, rather than an Error");

            run.runner.uncaughtError(undefined);
            run.runner.uncaughtError(Object.create(null));
            const uncaught = run.runner.getResults().uncaughtErrors;
            assert.equal(uncaught[0].message, "undefined was thrown, rather than an Error");
            assert.equal(uncaught[1].message, "a value with no text of its own was thrown, rather than an Error");
        });
    });
});

describe("a test that throws no value at all", () => {
    function _thrown(value: any): IRun {
        return _create(() => {
            selfIt("throws", () => {
                throw value;
            });
            selfIt("rejects", () => {
                return Promise.reject(value);
            });
            selfIt("passes", () => {});
        });
    }

    it("should fail for throw null, and a promise rejected with it", () => {
        const run = _thrown(null);

        return doAwait(run.runner.run(), () => {
            assert.deepEqual(run.ended, ["throws: failed", "rejects: failed", "passes: passed"]);
            assert.equal(run.errors[0].message, "The function threw null, rather than an Error");
            assert.equal(run.errors[1].message, "The promise was rejected with null, rather than an Error");
        });
    });

    it("should fail for every other value that is false", () => {
        return doAwait(_thrown(undefined).runner.run(), () => {
            const values: any[] = [undefined, 0, "", false];
            let idx = 0;

            function _next(): any {
                if (idx >= values.length) {
                    return;
                }

                const run = _thrown(values[idx++]);
                return doAwait(run.runner.run(), () => {
                    assert.deepEqual(run.ended, ["throws: failed", "rejects: failed", "passes: passed"], "for " + values[idx - 1]);

                    return _next();
                });
            }

            return _next();
        });
    });

    it("should fail a hook that throws one", () => {
        const run = _create(() => {
            selfDescribe("a suite", () => {
                selfBeforeAll(() => {
                    throw undefined;
                });
                selfIt("a test", () => {});
            });
        });

        return doAwait(run.runner.run(), () => {
            const results = run.runner.getResults();
            assert.equal(results.hookFailures.length, 1);
            assert.equal(results.hookFailures[0].message, "The function threw undefined, rather than an Error");
            assert.deepEqual(run.ended, ["a test: skipped"]);
        });
    });

    it("should give the text a hook threw", () => {
        const run = _create(() => {
            selfDescribe("a suite", () => {
                selfBeforeAll(() => {
                    throw "just text";
                });
                selfIt("a test", () => {});
            });
        });

        return doAwait(run.runner.run(), () => {
            assert.equal(run.runner.getResults().hookFailures[0].message, "just text");
        });
    });

    it("should still pass for done() given nothing", () => {
        const run = _create(() => {
            selfIt("a test", (done: any) => {
                done(undefined);
            });
        });

        return doAwait(run.runner.run(), () => {
            assert.deepEqual(run.ended, ["a test: passed"]);
        });
    });
});
