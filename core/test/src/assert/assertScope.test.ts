/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2024-2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import {
    objDefine, objDefineProp, objGetOwnPropertyDescriptor, objGetOwnPropertySymbols, objGetPrototypeOf, objHasOwnProperty
} from "@nevware21/ts-utils";
import { assert } from "../../../src/assert/assertClass";
import { expect } from "../../../src/assert/expect";
import { createAssertScope } from "../../../src/assert/assertScope";
import { AssertInstHandlers } from "../../../src/assert/interface/IAssertInstHandlers";
import { IAssertScope } from "../../../src/assert/interface/IAssertScope";
import { AssertScopeFuncDefs } from "../../../src/assert/interface/IAssertScopeFuncDef";
import { _createOpInst } from "../../../src/assert/internal/_instCreator";
import { _tripwireAssertHandlers } from "../../../src/assert/internal/_tripwireInst";
import { createContext } from "../../../src/assert/scopeContext";

describe("assertScope", () => {
    describe("createOperation", () => {
        // A scope function's own return value is replaced by the chain instance, so the call is observed
        // through the scope it ran in: it sees the scope's value and counts its invocations.
        let calls = 0;
        function answerFunc(this: IAssertScope) {
            calls++;
            assert.equal(this.context.value, 42);
        }

        beforeEach(() => {
            calls = 0;
        });

        it("shares one prototype between the operations created from a mutable definition table", () => {
            let scope = createAssertScope(createContext(42));
            const defs: AssertScopeFuncDefs<any> = { answer: { scopeFn: answerFunc } };

            let first = scope.createOperation<any>(defs);
            let second = scope.createOperation<any>(defs);

            first.answer();
            second.answer();
            assert.equal(calls, 2);
            assert.strictEqual(objGetPrototypeOf(first), objGetPrototypeOf(second), "the definitions should be bound once and shared");
            // The cache lives on the table, as a non-enumerable symbol, so the table's own keys are untouched.
            assert.deepEqual(Object.keys(defs), ["answer"]);
            assert.equal(objGetOwnPropertySymbols(defs).length, 1);
        });

        it("gives each instance its table's operations as its own properties, sharing their getters", () => {
            let scope = createAssertScope(createContext(42));
            const defs: AssertScopeFuncDefs<any> = { answer: { scopeFn: answerFunc } };

            let first = scope.createOperation<any>(defs);
            let second = scope.createOperation<any>(defs);

            // As in 0.1.8, when every instance defined its own: Object.keys() and hasOwnProperty() see them
            assert.deepEqual(Object.keys(first), ["answer"]);
            assert.isTrue(objHasOwnProperty(first, "answer"));
            assert.strictEqual(objGetOwnPropertyDescriptor(first, "answer").get, objGetOwnPropertyDescriptor(second, "answer").get, "the getter is created once, for the table");

            // What the table's prototype inherits stays inherited, as it was in 0.1.8
            assert.isFalse(objHasOwnProperty(first, "fail"));
            assert.isFalse(objHasOwnProperty(first, "fatal"));
            assert.isTrue("fail" in first);

            first.answer();
            second.answer();
            assert.equal(calls, 2);
        });

        it("never gives an instance one of Object's own names as its own", () => {
            let scope = createAssertScope(createContext(42));
            const defs: AssertScopeFuncDefs<any> = { answer: { scopeFn: answerFunc }, toString: { scopeFn: answerFunc } };

            let inst = scope.createOperation<any>(defs);

            assert.deepEqual(Object.keys(inst), ["answer"]);
            assert.isFalse(objHasOwnProperty(inst, "toString"));
            inst.toString();
            assert.equal(calls, 1, "the table's own toString still runs, from the prototype");
        });

        it("lets an operation an instance owns be replaced on that instance alone", () => {
            let scope = createAssertScope(createContext(42));
            const defs: AssertScopeFuncDefs<any> = { answer: { scopeFn: answerFunc } };

            let first = scope.createOperation<any>(defs);
            let second = scope.createOperation<any>(defs);
            objDefine(first, "answer", { v: "replaced" });

            assert.equal(first.answer, "replaced");
            second.answer();
            assert.equal(calls, 1);
        });

        it("gives each instance a shared prototype's own setter, or value, as the prototype has it", () => {
            // An operation is a getter, but a prototype may have either of the others
            let scope = createAssertScope(createContext(42));
            let set: any[] = [];
            let proto: any = {};
            objDefineProp(proto, "setter", { set: (value: any) => set.push(value), enumerable: true, configurable: false });
            objDefineProp(proto, "value", { value: "kept", writable: false, enumerable: true, configurable: false });

            let inst = _createOpInst(proto, scope);

            assert.deepEqual(Object.keys(inst), ["setter", "value"]);
            inst.setter = 1;
            assert.deepEqual(set, [1]);
            assert.isUndefined(objGetOwnPropertyDescriptor(inst, "setter").get, "a setter alone");
            assert.equal(inst.value, "kept");
            assert.isFalse(objGetOwnPropertyDescriptor(inst, "value").writable, "and no more writable than the prototype's");

            // Each copy is configurable, as each operation an instance owns is
            objDefine(inst, "value", { v: "replaced" });
            assert.equal(inst.value, "replaced");
            assert.equal(_createOpInst(proto, scope).value, "kept");
        });

        it("accepts a frozen or sealed definition table, which a read-only table used to be allowed to be", () => {
            let scope = createAssertScope(createContext(42));
            const frozen = Object.freeze({ answer: { scopeFn: answerFunc } }) as AssertScopeFuncDefs<any>;
            const sealed = Object.seal({ answer: { scopeFn: answerFunc } }) as AssertScopeFuncDefs<any>;

            // Neither may carry the cache, so each call gets its own prototype; both must still work, twice.
            scope.createOperation<any>(frozen).answer();
            scope.createOperation<any>(frozen).answer();
            scope.createOperation<any>(sealed).answer();
            scope.createOperation<any>(sealed).answer();
            assert.equal(calls, 4);

            assert.equal(objGetOwnPropertySymbols(frozen).length, 0, "nothing may be written onto a frozen table");
            assert.equal(objGetOwnPropertySymbols(sealed).length, 0, "nothing may be written onto a sealed table");
            assert.ok(Object.isFrozen(frozen));
            assert.ok(Object.isSealed(sealed));
        });

        it("decorates a fresh empty instance per call when a custom handler creator is in effect", () => {
            // The shared prototype derives from the default empty instance, so a scope with its own
            // handlers takes the per-instance path: a new empty instance each time, and no cache on the table.
            const custom: AssertInstHandlers = () => _tripwireAssertHandlers();
            let scope = createAssertScope(createContext(42), custom);
            const defs: AssertScopeFuncDefs<any> = { answer: { scopeFn: answerFunc } };

            let first = scope.createOperation<any>(defs);
            let second = scope.createOperation<any>(defs);
            first.answer();
            second.answer();

            assert.equal(calls, 2);
            assert.notStrictEqual(first, second);
            assert.equal(objGetOwnPropertySymbols(defs).length, 0, "the per-instance path never caches on the table");
        });

        it("decorates the object it is given and binds it to the scope", () => {
            let scope = createAssertScope(createContext(42));
            const defs: AssertScopeFuncDefs<any> = { answer: { scopeFn: answerFunc } };
            let target: any = { existing: "kept" };

            let decorated = scope.createOperation<any>(defs, target);
            decorated.answer();

            assert.strictEqual(decorated, target);
            assert.equal(target.existing, "kept");
            assert.equal(calls, 1);
            assert.equal(objGetOwnPropertySymbols(defs).length, 0, "a given object is decorated directly; the table carries no cache");
        });

        it("gives each step of an expect() chain its operations as its own, as in 0.1.8, and expect() itself none", () => {
            const inst: any = expect([1]);
            const has = (keys: string[], name: string) => keys.indexOf(name) !== -1;

            // expect(x) itself owned none of its operations in 0.1.8 either
            assert.deepEqual(Object.keys(inst), []);

            const toKeys = Object.keys(inst.to);
            for (const name of ["not", "be", "have", "deep", "include", "equal"]) {
                assert.isTrue(has(toKeys, name), "expect(x).to owns " + name);
            }

            for (const name of ["fail", "fatal", "constructor", "toString"]) {
                assert.isFalse(has(toKeys, name), "expect(x).to does not own " + name);
            }

            // Every step, however it is reached
            assert.isTrue(has(Object.keys(inst.to.be), "above"));
            assert.isTrue(has(Object.keys(inst.to.not), "equal"));
            assert.isTrue(has(Object.keys(inst.to.have), "property"));
            assert.isTrue(has(Object.keys(inst.to.deep), "equal"));
            assert.isTrue(has(Object.keys(inst.to.have.own), "include"));
            assert.isTrue(has(Object.keys(inst.is), "equal"));

            // ...and each still works
            expect([1]).to.have.lengthOf(1);
            expect(5).to.be.above(1);
            expect({ a: 1 }).to.deep.equal({ a: 1 });
        });
    });

    it("creates a new scope context", () => {
        let context = createContext("darkness");
        let scope = createAssertScope(context);

        assert.strictEqual(scope.context, context);
        scope.context.set("my", "old companion");

        assert.equal(scope.context.value, "darkness");
        assert.equal(scope.context.getMessage(""), "");
        assert.equal(scope.context.getMessage("hello"), "hello");
        assert.equal(scope.context.getMessage("hello {value}"), "hello \"darkness\"");
        assert.equal(scope.context.getMessage("hello {message}"), "hello {message}");
        assert.equal(scope.context.getMessage("hello {my}"), "hello \"old companion\"");
    });

    it("Includes the initMsg in the message", () => {
        let context = createContext("my", "hello silence");
        let scope = createAssertScope(context);

        assert.strictEqual(scope.context, context);
        context.set("my", "old companion");

        assert.equal(context.value, "my");
        assert.equal(context.getMessage(""), "hello silence");
        assert.equal(context.getMessage("hello"), "hello silence: hello");
        assert.equal(context.getMessage("hello {value}"), "hello silence: hello \"my\"");
        assert.equal(context.getMessage("hello {message}"), "hello silence: hello {message}");
        assert.equal(context.getMessage("hello {my}"), "hello silence: hello \"old companion\"");
    });

    it("Includes the initMsg in the message only once with child scope", () => {
        let context = createContext("hello", "darkness");
        let scope = createAssertScope(context);

        assert.strictEqual(scope.context, context);
        context.set("talk", "with you again");
        let childScope = scope.newScope("my");
        childScope.context.set("old", "companion");

        assert.equal(context.value, "hello");
        assert.equal(context.getMessage(""), "darkness");
        assert.equal(context.getMessage("hello"), "darkness: hello");
        assert.equal(context.getMessage("hello {value}"), "darkness: hello \"hello\"");
        assert.equal(context.getMessage("hello {message}"), "darkness: hello {message}");
        assert.equal(context.getMessage("hello {talk}"), "darkness: hello \"with you again\"");
        // Parent context should not be affected by child context
        assert.equal(context.getMessage("hello {my}"), "darkness: hello {my}");

        assert.equal(childScope.context.value, "my");
        assert.equal(childScope.context.getMessage(""), "darkness");
        assert.equal(childScope.context.getMessage("hello"), "darkness: hello");
        assert.equal(childScope.context.getMessage("hello {value}"), "darkness: hello \"my\"");
        assert.equal(childScope.context.getMessage("hello {message}"), "darkness: hello {message}");
        assert.equal(childScope.context.getMessage("hello {old}"), "darkness: hello \"companion\"");
        // Child context should include parent context
        assert.equal(childScope.context.getMessage("hello {talk}"), "darkness: hello \"with you again\"");
    });

    it("child scope should inherit parent values", () => {
        let context = createContext("hello", "darkness");
        let scope = createAssertScope(context);
        context.set("talk", "with you again");
        let childScope = scope.newScope();
        childScope.context.set("old", "companion");

        assert.notStrictEqual(childScope.context, context);
        assert.equal(childScope.context.getMessage("hello {talk}"), "darkness: hello \"with you again\"");
    });

    it("changing child scope context value should not affect parent scope", () => {
        let context = createContext("hello", "darkness");
        let scope = createAssertScope(context);
        context.set("talk", "with you again");
        let childScope = scope.newScope();
        childScope.context.set("old", "companion");

        assert.notStrictEqual(childScope.context, context);
        assert.equal(childScope.context.getMessage("hello {talk}"), "darkness: hello \"with you again\"");
        childScope.updateCtx("my");
        assert.equal(childScope.context.getMessage("hello {talk}"), "darkness: hello \"with you again\"");
        assert.equal(context.getMessage("hello {talk}"), "darkness: hello \"with you again\"");

        assert.equal(childScope.context.getMessage("hello {value}"), "darkness: hello \"my\"");
        assert.equal(context.getMessage("hello {value}"), "darkness: hello \"hello\"");
    });

    describe("isolated scope", () => {
        it("should not inherit the parent's values or initial message", () => {
            let context = createContext("hello", "darkness");
            let scope = createAssertScope(context);
            context.set("talk", "with you again");

            let isolated = scope.newScope("my", true);

            assert.notStrictEqual(isolated.context, context);
            assert.equal(isolated.context.value, "my");
            assert.equal(isolated.context.getMessage(""), "");
            assert.equal(isolated.context.getMessage("hello {talk}"), "hello {talk}");
            assert.equal(isolated.context.getMessage("hello {value}"), "hello \"my\"");

            // and nothing set on it reaches the parent
            isolated.context.set("old", "companion");
            assert.equal(context.getMessage("hello {old}"), "darkness: hello {old}");
        });

        it("should not inherit an eval override such as not", () => {
            let scope = createAssertScope(createContext(1));
            scope.updateCtx(1, {
                eval: (parent, expr, evalMsg) => parent.eval(!expr, evalMsg)
            });

            let child = scope.newScope();
            let isolated = scope.newScope(1, true);

            assert.throws(() => child.context.eval(true, "negated through the parent"));
            isolated.context.eval(true, "judged on its own");
            assert.throws(() => isolated.context.eval(false, "judged on its own"), /judged on its own/);
        });

        it("should keep the parent's configuration", () => {
            let scope = createAssertScope(createContext("x", undefined, undefined, undefined, { isVerbose: true }));
            let isolated = scope.newScope("y", true);

            assert.isTrue(scope.context.opts.isVerbose);
            assert.isTrue(isolated.context.opts.isVerbose);
        });
    });
});
