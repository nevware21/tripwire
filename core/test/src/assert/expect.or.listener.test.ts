/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { expect } from "../../../src/assert/expect";
import { assert } from "../../../src/assert/assertClass";
import { checkError } from "../support/checkError";
import { createSuite, useSuite, describe as selfDescribe } from "../../../src/suite/suite";
import { it as selfIt } from "../../../src/suite/it";
import { createTestRunner } from "../../../src/suite/runner";
import { IListener } from "../../../src/interfaces/IListener";
import { eListenerAction } from "../../../src/types/ListenerAction";
import { IDoneFn } from "../../../src/interfaces/suite/IDoneFn";
import { createPromise, IPromise } from "@nevware21/ts-async";
import { isPromiseLike } from "@nevware21/ts-utils";
import { IAssertInst } from "../../../src/assert/interface/IAssertInst";

function _caught(fn: () => void): any {
    try {
        fn();
    } catch (e) {
        return e;
    }

    return null;
}

function _settled(promise: PromiseLike<any>): IPromise<{ value?: any, reason?: any }> {
    return createPromise((resolve) => {
        promise.then((value) => resolve({ value: value }), (reason) => resolve({ reason: reason }));
    });
}

/*
 * `or` relies on a failing clause *throwing*. Two things could stop that or make it misleading: a
 * clause that defers its verdict to a promise, and an assertion listener that answers Continue
 * (which makes the context record a failure instead of throwing it). Both are pinned here.
 */
describe("expect.or -- clause verdicts", () => {
    describe("with a clause that returns a promise", () => {
        it("should return a promise, which resolves to the instance when that clause passes", () => {
            const calls: string[] = [];
            const result: IPromise<IAssertInst> = expect(5).or(async (e) => {
                calls.push("async");
                e.is.number();
            }, (e) => {
                calls.push("never");
                e.is.number();
            });

            assert.isTrue(isPromiseLike(result));
            return result.then((value) => {
                // An instance for the same value, to chain on from, as a synchronous or returns
                value.and.is.above(1);
                checkError(() => value.and.is.above(10), "expected 5 to be above 10");
                assert.deepEqual(calls, [ "async" ], "the clauses stop at the first that passes");
            });
        });

        it("should run the clauses after it once it fails, and pass when one of them does", () => {
            const calls: string[] = [];

            return expect(5).or(async (e) => {
                calls.push("first");
                e.is.string();
            }, (e) => {
                calls.push("second");
                e.is.number();
            }).then(() => {
                assert.deepEqual(calls, [ "first", "second" ]);
            });
        });

        it("should reject with the failure a synchronous or gives, when every clause fails", () => {
            const expected = _caught(() => {
                expect(5).or((e) => e.is.string(), (e) => e.is.above(10));
            });

            assert.isNotNull(expected);
            return _settled(expect(5).or(async (e) => e.is.string(), (e) => e.is.above(10))).then((outcome) => {
                assert.isDefined(outcome.reason, "rejected: " + JSON.stringify(outcome));
                assert.equal(outcome.reason.name, "AssertionFailure");
                assert.equal(outcome.reason.message, expected.message);
            });
        });

        it("should negate the whole of an async or under not", () => {
            return expect(5).not.or(async (e) => e.is.string(), (e) => e.is.above(10)).then(() => {
                return _settled(expect(5).not.or(async (e) => e.is.string(), async (e) => e.is.number()));
            }).then((outcome) => {
                assert.isDefined(outcome.reason, "a clause passed");
                assert.includes(outcome.reason.message, "not expected 5 to pass at least one of 2 assertions (failures: [\"expected 5 to be a string\"])");
            });
        });

        it("should stay synchronous until a clause returns a promise", () => {
            let asked = false;
            const result = expect(5).or((e) => e.is.number(), async (e) => {
                asked = true;
                e.is.number();
            });

            assert.isFalse(isPromiseLike(result), "the first clause passed, so no promise was ever made");
            assert.isFalse(asked);
        });

        it("should reject with an error that is not an assertion failure unchanged, and run no later clause", () => {
            const error = new TypeError("not an assertion");
            let later = false;

            return _settled(expect(5).or(() => createPromise<void>((_resolve, reject) => reject(error)), (e) => {
                later = true;
                e.is.number();
            })).then((outcome) => {
                assert.equal(outcome.reason, error);
                assert.isFalse(later);
            });
        });

        it("should reject with an AssertionFatal from a later clause unchanged", () => {
            return _settled(expect(5).or(async (e) => e.is.string(), (e) => e.is.oneOf(5 as any))).then((outcome) => {
                assert.isDefined(outcome.reason);
                assert.equal(outcome.reason.name, "AssertionFatal");
            });
        });

        it("should be typed as returning the instance while no clause is typed as returning a promise", () => {
            const inst: IAssertInst = expect(5).or((e) => e.is.number(), (e: any): any => e);
            inst.and.is.above(1);
        });
    });

    it("should word the failure so it reads correctly under not", () => {
        checkError(() => {
            expect(5).not.or((e) => e.is.string(), (e) => e.is.number());
        }, "not expected 5 to pass at least one of 2 assertions (failures: [\"expected 5 to be a string\"])");
    });

    describe("with an assertion listener that answers Continue", () => {
        function _run(testBody: () => any, onDone: (results: any, notified: string[]) => void, done: IDoneFn) {
            const testSuite = createSuite();
            const notified: string[] = [];

            useSuite(testSuite, () => {
                selfDescribe("Suite", () => {
                    selfIt("test", testBody);
                });
            });

            const runner = createTestRunner(testSuite);
            const listener: IListener = {
                onAssert(lazyContext) {
                    const context = lazyContext.v;
                    notified.push((context.passed ? "PASS " : "FAIL ") + context.message);
                    if (!context.passed) {
                        return { action: eListenerAction.Continue };
                    }
                }
            };

            runner.addListener(listener);
            runner.run().then(() => {
                try {
                    onDone(runner.getResults(), notified);
                    done();
                } catch (e) {
                    done.fail(e);
                }
            }, done.fail);
        }

        it("should pass the test when a later clause passes, notifying one assertion only", (done: IDoneFn) => {
            _run(() => {
                expect(5).or((e) => e.is.string(), (e) => e.is.number());
            }, (results, notified) => {
                assert.equal(results.passed, 1, "the test should pass");
                assert.equal(results.failed, 0, "a satisfied or must not record a deferred failure");
                assert.equal(notified.length, 1, "only the combined verdict is reported, not each clause: " + JSON.stringify(notified));
                assert.isTrue(notified[0].indexOf("PASS ") === 0, notified[0]);
            }, done);
        });

        it("should fail the test once when every clause fails", (done: IDoneFn) => {
            _run(() => {
                expect(5).or((e) => e.is.string(), (e) => e.is.above(10));
            }, (results, notified) => {
                assert.equal(results.failed, 1, "the test should fail");
                assert.equal(notified.length, 1, "one failure for the or, not one per clause: " + JSON.stringify(notified));
                assert.isTrue(notified[0].indexOf("FAIL ") === 0, notified[0]);
                assert.isTrue(notified[0].indexOf("expected 5 to be a string") !== -1, "the reasons should be listed: " + notified[0]);
            }, done);
        });

        it("should report only the combined verdict of an async or, once it is reached", (done: IDoneFn) => {
            _run(() => expect(5).or(async (e) => e.is.string(), (e) => e.is.number()), (results, notified) => {
                assert.equal(results.passed, 1, "the test should pass");
                assert.equal(results.failed, 0, "the async clause's failure must not be deferred onto the test");
                assert.equal(notified.length, 1, "only the combined verdict is reported: " + JSON.stringify(notified));
                assert.isTrue(notified[0].indexOf("PASS ") === 0, notified[0]);
            }, done);
        });

        it("should fail the test once when every async clause fails", (done: IDoneFn) => {
            _run(() => expect(5).or(async (e) => e.is.string(), async (e) => e.is.above(10)), (results, notified) => {
                assert.equal(results.failed, 1, "the test should fail");
                assert.equal(notified.length, 1, "one failure for the or, not one per clause: " + JSON.stringify(notified));
                assert.isTrue(notified[0].indexOf("FAIL ") === 0, notified[0]);
                assert.isTrue(notified[0].indexOf("expected 5 to be above 10") !== -1, "the reasons should be listed: " + notified[0]);
            }, done);
        });
    });
});
