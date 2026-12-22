/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2024-2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { assert } from "../../../src/assert/assertClass";
import { AssertionFailure } from "../../../src/assert/assertionFailure";
import { expect } from "../../../src/assert/expect";
import { checkError } from "../support/checkError";
import { ownWording } from "../support/ownWording";

describe("assert.throws", () => {

    it("Matching types but wrong message should throw AssertionFailure with a custom message", () => {
        checkError(() => {
            assert.throws(function() {
                throw new Error("This is a message");
            }, Error, "Another message");
        }, "expected [Function] to throw an error of type Error() with a message containing \"Another message\" but [Error:\"This is a message\"] was thrown", false);

        checkError(() => {
            assert.throws(function() {
                throw new TypeError("This is a message");
            }, ReferenceError, "This is a message");
        }, "expected [Function] to throw an error of type ReferenceError() with a message containing \"This is a message\" but [TypeError:\"This is a message\"] was thrown", false);
    });

    it("should pass when the function throws an error", () => {
        assert.throws(() => {
            throw new Error("test");
        });
    });

    it("should pass when the function throws a TypeError and checked against TypeError", () => {
        assert.throws(() => {
            throw new TypeError("test");
        }, TypeError);
    });

    it("should pass when the function throws an error with a message matching the regex", () => {
        assert.throws(() => {
            throw new Error("test");
        }, /test/);
    });

    it("should pass when the function throws an error with a message matching the string", () => {
        assert.throws(() => {
            throw new Error("test");
        }, Error, "test");
    });

    it("should throw AssertionFailure when the function does not throw an error", () => {
        checkError(() => {
            assert.throws(() => {});
        }, "expected [Function] to throw an error");

        expect(() => assert.throws(() => {})).toThrow(AssertionFailure);
    });

    it("should throw AssertionFailure when the function throws an error but checked against a different error type", () => {
        checkError(() => {
            assert.throws(() => {
                throw new Error("test");
            }, TypeError);
        }, "expected [Function] to throw an error of type TypeError() but threw [Error:\"test\"]", false);

        expect(() => assert.throws(() => {
            throw new Error("test");
        }, TypeError)).toThrow(AssertionFailure);
    });

    it("should throw AssertionFailure when the function throws an error but the message does not match the regex", () => {
        checkError(() => {
            assert.throws(() => {
                throw new Error("test");
            }, /nomatch/);
        }, "with a message matching /nomatch/", false);

        expect(() => assert.throws(() => {
            throw new Error("test");
        }, /nomatch/)).toThrow(AssertionFailure);
    });

    it("should throw AssertionFailure with a custom message when the function does not throw an error", () => {
        //assertConfig.fullStack = true;
        const customMessage = "Custom error message";

        checkError(() => {
            assert.throws(() => { }, null, customMessage);
        }, customMessage);

        expect(() => assert.throws(() => {}, null, null, customMessage)).toThrowError(new AssertionFailure(customMessage));
    });

    it("should fail with the message given after a message string or RegExp", () => {
        // Regression: the string or RegExp was shown in place of the message given after it, as in 0.1.8
        function failure(fn: () => void): string {
            try {
                fn();
            } catch (e) {
                // The error that was thrown follows the failure's own message
                return ownWording(e.message.split("\n\nCaused by: ")[0]);
            }

            return "(passed)";
        }

        const thrower = () => {
            throw new Error("test");
        };

        assert.equal(failure(() => assert.throws(thrower, /nomatch/, "custom message")), "custom message");
        assert.equal(failure(() => assert.throws(thrower, "nomatch", "custom message")), "custom message");
        assert.equal(failure(() => assert.throws(() => {}, /test/, "custom message")), "custom message");
        assert.equal(failure(() => assert.doesNotThrow(thrower, /test/, "custom message")), "not custom message");
        assert.equal(failure(() => expect(thrower).to.throw(/nomatch/, "custom message")), "custom message");

        // The string or RegExp is still what the error's message is checked against
        assert.equal(failure(() => assert.throws(thrower, /test/, "custom message")), "(passed)");
        assert.equal(failure(() => assert.doesNotThrow(thrower, /nomatch/, "custom message")), "(passed)");

        // After both criteria, the message comes first, unchanged
        assert.equal(failure(() => assert.throws(thrower, TypeError, /test/, "custom message")),
            "custom message: expected [Function:thrower] to throw an error of type TypeError() with a message matching /test/ but [Error:\"test\"] was thrown");
    });

    it("should match a string after the function or the error type against the message, as the node-assert guide warns", () => {
        function failure(fn: () => void): string {
            try {
                fn();
            } catch (e) {
                return ownWording(e.message.split("\n\nCaused by: ")[0]);
            }

            return "(passed)";
        }

        const invalid = () => {
            throw new TypeError("Invalid input");
        };

        // Node's assert takes each string as the message to fail with, and passes both
        assert.equal(failure(() => assert.throws(invalid, TypeError, "should throw a TypeError")),
            "expected [Function:invalid] to throw an error of type TypeError() with a message containing \"should throw a TypeError\" but [TypeError:\"Invalid input\"] was thrown");
        assert.equal(failure(() => assert.throws(invalid, "should throw")),
            "expected [Function:invalid] to throw an error with a message containing \"should throw\" but it was \"Invalid input\"");

        // The guide's forms, with the message to fail with fourth
        assert.equal(failure(() => assert.throws(invalid, TypeError, null, "should throw a TypeError")), "(passed)");
        assert.equal(failure(() => assert.throws(invalid, null, null, "should throw")), "(passed)");
        assert.equal(failure(() => assert.throws(invalid, TypeError, "Invalid input", "should throw a TypeError")), "(passed)");
        assert.equal(failure(() => assert.throws(() => {}, TypeError, null, "should throw a TypeError")),
            "should throw a TypeError: expected [Function] to throw an error");
        assert.equal(failure(() => assert.throws(() => {}, null, null, "should throw")),
            "should throw: expected [Function] to throw an error");

        // A message after a RegExp is the message to fail with in both
        assert.equal(failure(() => assert.throws(invalid, /Invalid/, "should fail")), "(passed)");
        assert.equal(failure(() => assert.throws(invalid, /failed/, "should fail")), "should fail");
    });

    it("should pass doesNotThrow given a message the error does not contain, as the node-assert guide warns", () => {
        function failure(fn: () => void): string {
            try {
                fn();
            } catch (e) {
                return ownWording(e.message.split("\n\nCaused by: ")[0]);
            }

            return "(passed)";
        }

        const invalid = () => {
            throw new TypeError("Invalid input");
        };

        // Node's assert takes each string as the message to fail with, and fails both
        assert.equal(failure(() => assert.doesNotThrow(invalid, "should not throw")), "(passed)");
        assert.equal(failure(() => assert.doesNotThrow(invalid, TypeError, "should not throw")), "(passed)");

        // The guide's forms, with the message to fail with fourth
        assert.equal(failure(() => assert.doesNotThrow(invalid, null, null, "should not throw")),
            "should not throw: not expected [Function:invalid] to throw an error but [TypeError:\"Invalid input\"] was thrown");
        assert.equal(failure(() => assert.doesNotThrow(invalid, TypeError, null, "should not throw a TypeError")),
            "should not throw a TypeError: not expected [Function:invalid] to throw an error of type TypeError() but threw [TypeError:\"Invalid input\"]");
        assert.equal(failure(() => assert.doesNotThrow(() => {}, null, null, "should not throw")), "(passed)");
    });

    it("should fail when a thrown value with no message is checked for a message string", () => {
        // Regression: checking a thrown null or undefined for a string threw a TypeError from indexOf, as in 0.1.8
        function caught(fn: () => void): any {
            try {
                fn();
            } catch (e) {
                return e;
            }

            return null;
        }

        const throwsNull = function throwsNull() {
            throw null;
        };
        const throwsUndefined = function throwsUndefined() {
            throw undefined;
        };

        let e = caught(() => assert.throws(throwsNull, "x"));
        assert.ok(e instanceof AssertionFailure, "fails as an assertion");
        assert.equal(ownWording(e.message), "expected [Function:throwsNull] to throw an error with a message containing \"x\" but it was null");

        e = caught(() => assert.throws(throwsUndefined, TypeError, "x"));
        assert.ok(e instanceof AssertionFailure, "fails as an assertion");
        assert.equal(ownWording(e.message), "expected [Function:throwsUndefined] to throw an error of type TypeError() with a message containing \"x\" but undefined was thrown");

        // A message that is missing contains nothing, so it is not thrown with one containing "x"
        assert.doesNotThrow(throwsNull, "x");
        assert.doesNotThrow(throwsUndefined, "x");
    });

    it("should assert when not passed a function", () => {
        checkError(() => {
            assert.throws(null as any);
        }, "expected null to be a function", false);

        expect(() => assert.throws(null as any)).toThrow(AssertionFailure);

        checkError(() => {
            assert.throws(undefined as any);
        }, "expected undefined to be a function", false);

        expect(() => assert.throws(undefined as any)).toThrow(AssertionFailure);

        checkError(() => {
            assert.throws(1 as any);
        }, "expected 1 to be a function", false);

        expect(() => assert.throws(1 as any)).toThrow(AssertionFailure);

        checkError(() => {
            assert.throws("test" as any);
        }, "expected \"test\" to be a function", false);

        expect(() => assert.throws("test" as any)).toThrow(AssertionFailure);
    });
});
