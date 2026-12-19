/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { createPromise, doAwait } from "@nevware21/ts-async";
import { getGlobal } from "@nevware21/ts-utils";
import { assert } from "../../../src/assert/assertClass";
import { TimeoutError } from "../../../src/errors/timeoutError";
import { afterAll as selfAfterAll } from "../../../src/suite/after";
import { beforeAll as selfBeforeAll } from "../../../src/suite/before";
import { it as selfIt } from "../../../src/suite/it";
import { createTestRunner } from "../../../src/suite/runner";
import { createSuite, describe as selfDescribe, useSuite } from "../../../src/suite/suite";

const _gbl: any = getGlobal();
const _realSetTimeout = setTimeout;

/** A fake clock, as sinon's: its timers never fire by themselves, and its time only moves when told to. */
interface IFakeClock {
    now: number;
    scheduled: number;
    restore(): void;
}

function _installFakeClock(): IFakeClock {
    const realDate = _gbl.Date;
    const realNow = realDate.now;
    const realSet = _gbl.setTimeout;
    const realClear = _gbl.clearTimeout;
    const clock: IFakeClock = {
        now: 1000,
        scheduled: 0,
        restore: () => {
            realDate.now = realNow;
            _gbl.Date = realDate;
            _gbl.setTimeout = realSet;
            _gbl.clearTimeout = realClear;
        }
    };

    function FakeDate() {
        return new realDate(clock.now);
    }

    FakeDate.now = () => clock.now;
    _gbl.Date = FakeDate;
    // As sinon.stub(Date, "now") does: the Date saved before has it too
    realDate.now = () => clock.now;
    _gbl.setTimeout = () => {
        clock.scheduled++;
        return clock.scheduled;
    };
    _gbl.clearTimeout = () => {};

    return clock;
}

/** Runs the tests `define` declares in a runner of their own, and gives back its results. */
function _run(define: () => void) {
    const root = createSuite();
    useSuite(root, define);

    const errors: any[] = [];
    const runner = createTestRunner(root);
    runner.addListener({
        onDone: (_event: any, context: any) => {
            const ctx = context && context.v;
            if (ctx && ctx.test && ctx.end && ctx.end.error) {
                errors.push(ctx.end.error);
            }
        }
    });

    return doAwait(runner.run(), () => ({ results: runner.getResults(), errors: errors }));
}

describe("tests that fake the clock", () => {
    it("should not time out a test that moves a fake clock past its timeout", () => {
        return doAwait(_run(() => {
            selfDescribe("fake clock", () => {
                let clock: IFakeClock;
                selfBeforeAll(() => {
                    clock = _installFakeClock();
                });
                selfAfterAll(() => {
                    clock.restore();
                });

                selfIt("synchronous", () => {
                    clock.now += 10000;
                });

                selfIt("asynchronous", () => {
                    clock.now += 10000;
                    return Promise.resolve();
                });

                selfIt("with done", (done: any) => {
                    clock.now += 10000;
                    done();
                });
            });
        }), (run) => {
            assert.equal(run.results.passed, 3, "passed: " + run.errors.join("\n"));
            assert.equal(run.results.failed, 0);
            assert.isTrue(run.results.duration < 10000, "the run took as long as it did, not the fake clock's " + run.results.duration);
        });
    });

    it("should still time out a test that never ends, whose setTimeout is fake", () => {
        let clock: IFakeClock;

        return doAwait(_run(() => {
            selfIt("never ends", function (this: any) {
                this.timeout(20);
                clock = _installFakeClock();

                return createPromise<void>(() => {
                    // Never settles
                });
            });

            selfIt("runs next", () => {
                clock.restore();
            });
        }), (run) => {
            assert.equal(run.results.failed, 1);
            assert.equal(run.results.passed, 1);
            assert.ok(run.errors[0] instanceof TimeoutError);
            assert.equal(run.errors[0].message, "Timeout of 20ms exceeded");
            assert.equal(clock.scheduled, 0, "the runner scheduled nothing with the fake setTimeout");
        });
    });

    it("should still time out a synchronous test that takes too long by the real clock", () => {
        return doAwait(_run(() => {
            selfIt("slow", function (this: any) {
                this.timeout(5);
                const clock = _installFakeClock();
                clock.restore();

                const start = Date.now();
                while (Date.now() - start < 30) {
                    // Busy
                }
            });
        }), (run) => {
            assert.equal(run.results.failed, 1);
            assert.equal(run.errors[0].message, "Timeout of 5ms exceeded");
        });
    });

    it("should leave the globals as they were", () => {
        assert.equal(_gbl.setTimeout, _realSetTimeout);
    });
});
