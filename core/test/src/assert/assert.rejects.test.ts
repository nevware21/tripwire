/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { createSyncPromise } from "@nevware21/ts-async";
import { assert } from "../../../src/assert/assertClass";
import { AssertionFailure } from "../../../src/assert/assertionFailure";
import { ownWording } from "../support/ownWording";

async function _fails(fn: () => PromiseLike<any>): Promise<any> {
    try {
        await fn();
    } catch (e) {
        return e;
    }
    return null;
}

describe("assert.rejects / assert.doesNotReject", () => {
    it("rejects passes for a rejected promise or function", async () => {
        await assert.rejects(Promise.reject(new Error("test")));
        await assert.rejects(() => Promise.reject(new Error("test")));
        await assert.rejects(async () => {
            throw new TypeError("bad");
        }, TypeError);
        await assert.rejects(async () => {
            throw new Error("bad thing");
        }, /bad/);
        await assert.rejects(async () => {
            throw new Error("bad thing");
        }, "bad");
    });

    it("rejects fails when the promise resolves", async () => {
        let e = await _fails(() => assert.rejects(Promise.resolve(1)));
        assert.ok(e instanceof AssertionFailure);
        e = await _fails(() => assert.rejects(async () => 1));
        assert.ok(e instanceof AssertionFailure);
    });

    it("rejects fails when the reason does not match", async () => {
        let e = await _fails(() => assert.rejects(async () => {
            throw new Error("x");
        }, TypeError));
        assert.ok(e instanceof AssertionFailure);
        e = await _fails(() => assert.rejects(async () => {
            throw new Error("x");
        }, /nope/));
        assert.ok(e instanceof AssertionFailure);
    });

    it("rejects propagates a synchronous throw from the function", async () => {
        let e = await _fails(() => assert.rejects((() => {
            throw new RangeError("sync");
        }) as any));
        assert.ok(e instanceof RangeError);
    });

    it("rejects fails for a non promise value", async () => {
        let e = await _fails(() => assert.rejects(42 as any));
        assert.ok(e);
    });

    it("doesNotReject passes when not rejected", async () => {
        await assert.doesNotReject(Promise.resolve(1));
        await assert.doesNotReject(async () => 42);
        await assert.doesNotReject(async () => {
            throw new Error("other");
        }, /test/);
    });

    it("doesNotReject fails when rejected", async () => {
        let e = await _fails(() => assert.doesNotReject(Promise.reject(new Error("test"))));
        assert.ok(e instanceof AssertionFailure);
        e = await _fails(() => assert.doesNotReject(async () => {
            throw new Error("test");
        }, /test/));
        assert.ok(e instanceof AssertionFailure);
    });

    /*
     * A rejection that is an assertion failure is examined as throws() examines one: its message, first read
     * by rejects(), says what the failed assertion was doing (see errorSupport.test.ts), whichever kind of
     * promise delivers the rejection -- one that calls its handlers later, or one that calls them at once.
     */
    describe("a rejection that is an assertion failure", () => {
        const described = "expected \"a\" to equal \"b\" ::: running \"equal()\" with (\"a\") and props: {\"showDiff\":true,\"$exec\":\"equalsFunc\",\"expected\":\"b\"}";

        function failing(keep: (e: any) => void): () => void {
            return () => {
                try {
                    assert.equal("a", "b");
                } catch (e) {
                    keep(e);
                    throw e;
                }
            };
        }

        it("is described when rejects() examines it, as when throws() does", async () => {
            let examined: any = null;
            assert.throws(failing((e) => examined = e));
            assert.equal(examined.message, described, "throws()");

            let rejected: any = null;
            await assert.rejects(async () => failing((e) => rejected = e)());
            assert.equal(rejected.message, described, "rejects() of a native promise");

            let syncRejected: any = null;
            await assert.rejects(() => createSyncPromise((resolve, reject) => {
                try {
                    failing((e) => syncRejected = e)();
                } catch (e) {
                    reject(e);
                }
            }));
            assert.equal(syncRejected.message, described, "rejects() of a promise that calls its handlers at once");
        });

        it("is described in the failure of a rejects() or doesNotReject() that examined it", async () => {
            let e = await _fails(() => assert.rejects(async () => assert.equal("a", "b"), TypeError));
            assert.includes(e.message, "but it rejected with [AssertionFailure:\"" + described + "\"]");
            assert.includes(e.message, "\n\nCaused by: " + described);

            e = await _fails(() => assert.doesNotReject(async () => assert.equal("a", "b")));
            assert.includes(e.message, "but it rejected with [AssertionFailure:\"" + described + "\"]");
        });
    });

    /*
     * A failure names the promise, or the function returning it, that was given, and says how it rejected:
     * the criteria are those of throws(), but the wording is of a rejection. A negated failure reads as every
     * negated assertion does ("not expected ..."), and a message given in place of the description is used
     * as it is by throws(), with "not " before it when negated.
     */
    describe("the failure message", () => {
        const boom = async function boom() {
            throw new Error("boom");
        };

        async function wording(fn: () => PromiseLike<any>): Promise<string> {
            let e = await _fails(fn);
            assert.ok(e instanceof AssertionFailure, "the assertion failed");

            // The rejection the failure was examining follows its own description
            return ownWording(e.message.split("\n\nCaused by: ")[0]);
        }

        it("of doesNotReject() names what was given and how it rejected", async () => {
            assert.equal(await wording(() => assert.doesNotReject(Promise.reject(new Error("boom")))),
                "not expected [Promise:{}] to reject but it rejected with [Error:\"boom\"]");
            assert.equal(await wording(() => assert.doesNotReject(boom)),
                "not expected [Function:boom] to reject but it rejected with [Error:\"boom\"]");
            assert.equal(await wording(() => assert.doesNotReject(Promise.reject("nope"))),
                "not expected [Promise:{}] to reject but it rejected with \"nope\"");
            assert.equal(await wording(() => assert.doesNotReject(boom, /boom/)),
                "not expected [Function:boom] to reject with a message matching /boom/ but it was \"boom\"");
            assert.equal(await wording(() => assert.doesNotReject(boom, Error)),
                "not expected [Function:boom] to reject with an error of type Error() but it rejected with [Error:\"boom\"]");
            assert.equal(await wording(() => assert.doesNotReject(boom, Error, "boo")),
                "not expected [Function:boom] to reject with an error of type Error() with a message containing \"boo\" but it rejected with [Error:\"boom\"]");
        });

        it("of rejects() names what was given and how it rejected", async () => {
            assert.equal(await wording(() => assert.rejects(boom, TypeError)),
                "expected [Function:boom] to reject with an error of type TypeError() but it rejected with [Error:\"boom\"]");
            assert.equal(await wording(() => assert.rejects(boom, new TypeError("x"))),
                "expected [Function:boom] to reject with a [TypeError:\"x\"] instance but it rejected with [Error:\"boom\"]");
            assert.equal(await wording(() => assert.rejects(boom, /zzz/)),
                "expected [Function:boom] to reject with a message matching /zzz/ but it was \"boom\"");
            assert.equal(await wording(() => assert.rejects(boom, "zzz")),
                "expected [Function:boom] to reject with a message containing \"zzz\" but it was \"boom\"");
            assert.equal(await wording(() => assert.rejects(Promise.resolve(1))), "expected [Promise:{}] to reject");
        });

        it("of a rejection with no reason checked for a message string fails, rather than throwing a TypeError", async () => {
            assert.equal(await wording(() => assert.rejects(Promise.reject(), "x")),
                "expected [Promise:{}] to reject with a message containing \"x\" but it was undefined");
            assert.equal(await wording(() => assert.rejects(Promise.reject(null), Error, "x")),
                "expected [Promise:{}] to reject with an error of type Error() with a message containing \"x\" but it rejected with null");

            // A missing reason has no message containing "x", so it is not rejected with one
            await assert.doesNotReject(Promise.reject(), "x");
        });

        it("of a string after the error type is a message to match, as the node-assert guide warns", async () => {
            const invalid = async function invalid() {
                throw new TypeError("Invalid input");
            };

            // Node's assert takes the string as the message to fail with, and passes
            assert.equal(await wording(() => assert.rejects(invalid, TypeError, "should reject")),
                "expected [Function:invalid] to reject with an error of type TypeError() with a message containing \"should reject\" but it rejected with [TypeError:\"Invalid input\"]");

            // The guide's form, with the message to fail with fourth
            await assert.rejects(invalid, TypeError, null, "should reject");
            assert.equal(await wording(() => assert.rejects(Promise.resolve(1), TypeError, null, "should reject")),
                "should reject: expected [Promise:{}] to reject");
        });

        it("of doesNotReject given a message the error does not contain is no failure, as the node-assert guide warns", async () => {
            // Node's assert takes each string as the message to fail with, and fails both
            await assert.doesNotReject(Promise.reject(new TypeError("Invalid input")), "should not reject");
            await assert.doesNotReject(Promise.reject(new TypeError("Invalid input")), TypeError, "should not reject");

            // The guide's form, with the message to fail with fourth
            assert.equal(await wording(() => assert.doesNotReject(Promise.reject(new TypeError("Invalid input")), null, null, "should not reject")),
                "should not reject: not expected [Promise:{}] to reject but it rejected with [TypeError:\"Invalid input\"]");
            await assert.doesNotReject(Promise.resolve(1), null, null, "should not reject");
        });

        it("uses a message given after the criteria, whichever way the promise settles", async () => {
            assert.equal(await wording(() => assert.rejects(boom, /zzz/, "custom message")), "custom message");
            assert.equal(await wording(() => assert.rejects(Promise.resolve(1), /zzz/, "custom message")), "custom message");
            assert.equal(await wording(() => assert.doesNotReject(boom, /boom/, "custom message")), "not custom message");

            // After both criteria it comes first, as it does for throws()
            assert.equal(await wording(() => assert.rejects(Promise.resolve(1), Error, /zzz/, "custom message")),
                "custom message: expected [Promise:{}] to reject");
            assert.equal(await wording(() => assert.doesNotReject(boom, Error, /boom/, "custom message")),
                "custom message: not expected [Function:boom] to reject with an error of type Error() with a message matching /boom/ but it rejected with [Error:\"boom\"]");
        });
    });
});
