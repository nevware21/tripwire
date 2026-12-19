/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { arrForEach } from "@nevware21/ts-utils";
import { assert } from "../../../src/assert/assertClass";
import { createAssertScope } from "../../../src/assert/assertScope";
import { AssertionFailure } from "../../../src/assert/assertionFailure";
import { AssertionFatal } from "../../../src/assert/assertionFatal";
import { expect } from "../../../src/assert/expect";
import { IAssertScope } from "../../../src/assert/interface/IAssertScope";
import { createContext } from "../../../src/assert/scopeContext";

function _failure(fn: () => void): any {
    try {
        fn();
    } catch (e) {
        return e;
    }

    throw new Error("Nothing was thrown");
}

/**
 * fail() and fatal() say what was running, as the failure of any other operation does, wherever they are
 * asked for.
 */
describe("the messages of fail() and fatal()", () => {
    interface ICase {
        name: string;
        fn: () => void;
        starts: string;
        fatal?: boolean;
    }

    const cases: ICase[] = [
        { name: "expect(5).fail()", fn: () => expect(5).fail(), starts: "assertion failure ::: running \"fail()\" with (5) and props: " },
        { name: "expect(5).fail(message)", fn: () => expect(5).fail("boo"), starts: "boo ::: running \"fail()\" with (5) and props: " },
        { name: "expect(5).to.fail()", fn: () => (expect(5).to as any).fail("boo"), starts: "boo ::: running \"to->fail()\" with (5) and props: " },
        { name: "expect(5).not.fail()", fn: () => expect(5).not.fail("boo"), starts: "boo ::: running \"not->fail()\" with (5) and props: " },
        { name: "expect(5).fatal()", fn: () => expect(5).fatal("boo"), starts: "boo ::: running \"fatal()\" with (5) and props: ", fatal: true },
        { name: "the fail() of a chain after an operation", fn: () => expect(5).to.equal(5).and.fail("boo"), starts: "boo ::: running \"to->equal()->and->fail()\" with (5) and props: " },
        { name: "the fail() of a scope", fn: () => createAssertScope(createContext(5)).fail("boo"), starts: "boo ::: running \"fail()\" with (5) and props: " },
        { name: "the fatal() of a scope", fn: () => createAssertScope(createContext(5)).fatal("boo"), starts: "boo ::: running \"fatal()\" with (5) and props: ", fatal: true },
        { name: "assert.fail()", fn: () => assert.fail(), starts: "assertion failure ::: running \"fail()\" and props: " },
        { name: "assert.fatal()", fn: () => assert.fatal(), starts: "fatal assertion failure ::: running \"fatal()\" and props: ", fatal: true },
        {
            name: "a function run with exec(), which names no operation",
            fn: () => createAssertScope(createContext(5)).exec(function (this: IAssertScope) {
                this.fail("boo");
            }, [], "mine()"),
            starts: "boo ::: running \"fail()\" with (5) and props: "
        }
    ];

    arrForEach(cases, (theCase) => {
        it("should say what was running for " + theCase.name, () => {
            const error = _failure(theCase.fn);

            assert.ok(error instanceof (theCase.fatal ? AssertionFatal : AssertionFailure));
            assert.equal(error.message.substring(0, theCase.starts.length), theCase.starts);
            assert.equal(error.message.split(" ::: ").length, 2, "once: " + error.message);
        });
    });

    it("should leave the chain as it was", () => {
        const chain = expect(5).not;
        _failure(() => chain.fail("boo"));

        const error = _failure(() => chain.equal(5));
        assert.includes(error.message, "running \"not->equal()\" with (5)");
    });
});

/**
 * An operation that refuses what it was given, such as `throws(null)`, fails with fatal() while it runs: that is
 * the operation's own failure, so it names the operation alone, as in 0.1.8, not fatal() after it.
 */
describe("the fatal() of an operation while it runs", () => {
    interface IOpCase {
        name: string;
        fn: () => any;
        operator: string;
        opPath: string[];
        starts: string;
    }

    const cases: IOpCase[] = [
        {
            name: "assert.throws(null)",
            fn: () => assert.throws(null as any),
            operator: "throws()",
            opPath: ["throws()"],
            starts: "expected null to be a function ::: running \"throws()\" and props: "
        },
        {
            name: "expect(5).to.throw()",
            fn: () => expect(5).to.throw(),
            operator: "throw()",
            opPath: ["to", "throw()"],
            starts: "expected 5 to be a function ::: running \"to->throw()\" with (5) and props: "
        },
        {
            name: "expect({}).to.have.any.keys()",
            fn: () => (expect({}).to.have.any as any).keys(),
            operator: "keys",
            opPath: ["to", "have", "any", "keys", "keys"],
            starts: "expected at least one key to be provided [] ::: running \"to->have->any->keys->keys\" with ({}) and props: "
        },
        {
            name: "assert.hasAnyKeys({}, [])",
            fn: () => assert.hasAnyKeys({}, []),
            operator: "keys",
            opPath: ["hasAnyKeys()", "has", "any", "keys", "keys"],
            starts: "expected at least one key to be provided [] ::: running \"hasAnyKeys()->has->any->keys->keys\" with ({}) and props: "
        },
        {
            name: "assert.isEmpty(true)",
            fn: () => assert.isEmpty(true as any),
            operator: "isEmpty()",
            opPath: ["isEmpty()"],
            starts: "unsupported primitive true ::: running \"isEmpty()\" with (true) and props: "
        },
        {
            name: "expect(5).to.change(target, prop)",
            fn: () => expect(5).to.change({ a: 1 }, "a"),
            operator: "change()",
            opPath: ["to", "change()"],
            starts: "expected 5 to be a function ::: running \"to->change()\" with (5) and props: "
        },
        {
            name: "assert.rejects(5)",
            fn: () => assert.rejects(5 as any),
            operator: "rejects()",
            opPath: ["rejects()"],
            starts: "expected 5 to be a function or a Promise ::: running \"rejects()\" with (5) and props: "
        }
    ];

    arrForEach(cases, (theCase) => {
        it("should name only the operation for " + theCase.name, () => {
            const error = _failure(theCase.fn);

            assert.ok(error instanceof AssertionFatal, error.message);
            assert.equal(error.operator, theCase.operator);
            assert.deepEqual(error.props.opPath, theCase.opPath);
            assert.equal(error.message.substring(0, theCase.starts.length), theCase.starts);
            assert.equal(error.message.indexOf("fatal()"), -1, error.message);
        });
    });

    it("should name only the operation when the function given to rejects() does not return a promise", () => {
        return assert.rejects((() => 5) as any).then(() => {
            assert.fail("expected the check to reject");
        }, (error: any) => {
            assert.ok(error instanceof AssertionFatal, error.message);
            assert.equal(error.operator, "rejects()");
            assert.deepEqual(error.props.opPath, ["rejects()"]);
            assert.includes(error.message, "expected [Function] to return a Promise ::: running \"rejects()\" with ([Function]) and props: ");
            assert.equal(error.message.indexOf("fatal()"), -1, error.message);
        });
    });
});
