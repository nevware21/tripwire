/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as vm from "vm";
import { assert, expect } from "@nevware21/tripwire";
import { addAssertionValues, formatAssertionValue, getAssertionDetail, getAssertionValues } from "../../../src/shared/assertionValues";

/**
 * The expected and actual values the interactive page shows beside a failed assertion. The browser
 * and worker targets read them from the error where the assertion failed and send them on as text,
 * so what is pinned here is that text, and which errors have values at all.
 */
describe("assertionValues", () => {

    /** What a failing assertion threw. */
    function thrownBy(fn: () => void): any {
        try {
            fn();
        } catch (e) {
            return e;
        }

        assert.fail("expected the assertion to fail");
    }

    describe("formatAssertionValue", () => {
        it("should write strings, objects and arrays as JSON, and other primitives as they read in code", () => {
            assert.equal(formatAssertionValue("text"), "\"text\"");
            assert.equal(formatAssertionValue({ a: [ 1, "b" ] }), "{\"a\":[1,\"b\"]}");
            assert.equal(formatAssertionValue(42), "42");
            assert.equal(formatAssertionValue(NaN), "NaN", "not JSON's null");
            assert.equal(formatAssertionValue(true), "true");
            assert.equal(formatAssertionValue(null), "null");
            assert.equal(formatAssertionValue(undefined), "undefined");
            assert.equal(formatAssertionValue(Symbol("s")), "Symbol(s)");
        });

        it("should name a function, and write a cycle or a deep value without following it", () => {
            function named() {
                // Only its name is shown
            }

            assert.equal(formatAssertionValue(named), "[Function: named]");
            assert.equal(formatAssertionValue(() => 1), "[Function]", "an arrow function assigned nowhere has no name");

            const cycle: any = { };
            cycle.self = cycle;
            assert.equal(formatAssertionValue(cycle), "{\"self\":[Circular]}");
            assert.equal(formatAssertionValue({ a: { b: { c: { d: { e: 1 } } } } }), "{\"a\":{\"b\":{\"c\":{\"d\":[Object]}}}}");
            assert.equal(formatAssertionValue([ [ [ [ [ 1 ] ] ] ] ]), "[[[[[Array]]]]]");
        });

        it("should write symbols, which cannot be concatenated into a string, as they read in code", () => {
            assert.equal(formatAssertionValue(Symbol()), "Symbol()");
            assert.equal(formatAssertionValue(Symbol.iterator), "Symbol(Symbol.iterator)");
            assert.equal(formatAssertionValue({ s: Symbol("in") }), "{\"s\":Symbol(in)}");
            assert.equal(formatAssertionValue([ Symbol("x") ]), "[Symbol(x)]", "not JSON's null");
        });

        it("should run nothing of the value's own -- no getter, setter, toJSON or toString -- as it runs inside the assertion", () => {
            let runs = 0;
            const value = {
                plain: 1,
                get lazy() {
                    runs++;
                    return 2;
                },
                set only(_: any) {
                    runs++;
                },
                get both() {
                    runs++;
                    return 3;
                },
                set both(_: any) {
                    runs++;
                },
                toJSON: () => {
                    runs++;
                    return "json";
                },
                toString: () => {
                    runs++;
                    return "text";
                }
            };

            assert.equal(formatAssertionValue(value),
                "{\"plain\":1,\"lazy\":[Getter],\"only\":[Setter],\"both\":[Getter/Setter],\"toJSON\":[Function: toJSON],\"toString\":[Function: toString]}");
            assert.equal(runs, 0);

            const fn = function() {
                // Its name is a getter that throws
            };
            Object.defineProperty(fn, "name", {
                get: () => {
                    runs++;
                    throw new Error("name getter throws");
                }
            });
            assert.equal(formatAssertionValue(fn), "[Function]");
            assert.equal(runs, 0, "not even a function's name getter");
        });

        it("should never throw: not for a proxy whose traps throw, nor a revoked one", () => {
            const hostile = new Proxy({}, {
                ownKeys: () => {
                    throw new Error("no keys");
                }
            });
            assert.equal(formatAssertionValue(hostile), "[object]");

            const revocable = Proxy.revocable({}, {});
            revocable.revoke();
            assert.equal(formatAssertionValue(revocable.proxy), "[object]");
        });

        it("should write a date as its ISO time and a regular expression as its literal", () => {
            assert.equal(formatAssertionValue(new Date(0)), "1970-01-01T00:00:00.000Z");
            assert.equal(formatAssertionValue(new Date(NaN)), "Invalid Date");
            assert.equal(formatAssertionValue({ at: /a+b/gi }), "{\"at\":/a+b/gi}");
        });

        it("should cut a very long value short", () => {
            const text = formatAssertionValue("x".repeat(5000));

            assert.equal(text.length, 1003);
            assert.isTrue(text.endsWith("..."));
        });

        it("should stop writing a long array or object once it is too long to show", () => {
            const big: any = {};
            for (let lp = 0; lp < 20000; lp++) {
                big["key" + lp] = lp;
            }

            [ new Array(100000).fill(12345), big ].forEach((value) => {
                const text = formatAssertionValue(value);
                assert.equal(text.length, 1003);
                assert.isTrue(text.endsWith("..."));
            });
        });

        it("should write a typed array by index, without listing millions of keys inside the assertion", () => {
            const bytes = new Uint8Array(16 * 1024 * 1024);
            bytes[1] = 7;

            const started = Date.now();
            const text = formatAssertionValue(bytes);

            assert.isTrue(text.indexOf("Uint8Array(16777216) [0,7,0,") === 0, text.substring(0, 40));
            assert.isTrue(text.endsWith("..."));
            assert.isBelow(text.length, 4096, "a page's worth of it, not all 16MB");
            // Coarse, for a loaded machine: listing all 16M keys first takes many seconds, not a few
            assert.isBelow(Date.now() - started, 5000, "no listing of every key first");
            assert.equal(formatAssertionValue(new Float64Array([ 1.5, -0 ])), "Float64Array(2) [1.5,-0]");
            assert.equal(formatAssertionValue(new BigInt64Array([ BigInt(3) ])), "BigInt64Array(1) [3n]");
            assert.equal(formatAssertionValue(new ArrayBuffer(8)), "ArrayBuffer(8)");
            assert.equal(formatAssertionValue(new DataView(new ArrayBuffer(4))), "DataView(4)");
        });

        it("should show what a Map, Set or Error holds, which has no keys of its own", () => {
            assert.equal(formatAssertionValue(new Map<any, any>([ [ "a", 1 ], [ 2, { b: [ 3 ] } ] ])), "Map(2) {\"a\" => 1,2 => {\"b\":[3]}}");
            assert.notEqual(formatAssertionValue(new Map([ [ 1, 2 ] ])), formatAssertionValue(new Map([ [ 1, 3 ] ])), "two different maps no longer read the same");
            assert.equal(formatAssertionValue(new Set([ "x", Symbol("y") ])), "Set(2) {\"x\",Symbol(y)}");
            assert.equal(formatAssertionValue(new TypeError("bad input")), "TypeError: bad input");
            assert.equal(formatAssertionValue(new Error()), "Error");

            const big = new Map<number, number>();
            for (let lp = 0; lp < 50000; lp++) {
                big.set(lp, lp);
            }
            assert.isTrue(formatAssertionValue(big).indexOf("Map(50000) {0 => 0,1 => 1,") === 0);
            assert.isTrue(formatAssertionValue(big).endsWith("..."));
        });

        it("should name the class an object was made by, read without running its getters", () => {
            class Point {
                public x = 1;
                public get length(): number {
                    throw new Error("a getter on the prototype is never run");
                }
            }

            assert.equal(formatAssertionValue(new Point()), "Point {\"x\":1}");
            assert.equal(formatAssertionValue({ a: 1 }), "{\"a\":1}", "a plain object needs no name");
            assert.equal(formatAssertionValue(Object.assign(Object.create(null), { a: 1 })), "{\"a\":1}", "nor one with no prototype");
        });

        it("should write a boxed primitive as the value it holds, read by the built-in rather than its own valueOf", () => {
            /* eslint-disable no-new-wrappers */
            assert.equal(formatAssertionValue(new Number(5)), "[Number: 5]");
            assert.equal(formatAssertionValue(new String("ab")), "[String: \"ab\"]", "never its characters as keys");
            assert.equal(formatAssertionValue(new Boolean(false)), "[Boolean: false]");
            /* eslint-enable no-new-wrappers */
            assert.equal(formatAssertionValue(Object(BigInt(1))), "[BigInt: 1n]");
            assert.equal(formatAssertionValue(Object(Symbol("s"))), "[Symbol: Symbol(s)]");
            assert.notEqual(formatAssertionValue(Object(5)), formatAssertionValue(Object(6)), "so two different ones no longer read the same");

            const own = Object.assign(Object(7), { valueOf: () => { throw new Error("its own valueOf is never run"); } });
            assert.equal(formatAssertionValue(own), "[Number: 7]");
            const posing = { [Symbol.toStringTag]: "Number" };
            assert.isFalse(formatAssertionValue(posing).indexOf("[Number:") === 0, "one only claiming to be a number is not read as one");
            assert.equal(formatAssertionValue(vm.runInNewContext("new Number(3)")), "[Number: 3]", "nor does another window's differ");
        });

        it("should write a date, regular expression, error or boxed value whole however deep it is, as it holds nothing to cut short", () => {
            assert.equal(formatAssertionValue({ a: { b: { c: { d: new Date(0) } } } }), "{\"a\":{\"b\":{\"c\":{\"d\":1970-01-01T00:00:00.000Z}}}}");
            assert.equal(formatAssertionValue({ a: { b: { c: { d: /x/g } } } }), "{\"a\":{\"b\":{\"c\":{\"d\":/x/g}}}}");
            assert.equal(formatAssertionValue({ a: { b: { c: { d: new TypeError("deep") } } } }), "{\"a\":{\"b\":{\"c\":{\"d\":TypeError: deep}}}}");
            assert.equal(formatAssertionValue({ a: { b: { c: { d: Object(1) } } } }), "{\"a\":{\"b\":{\"c\":{\"d\":[Number: 1]}}}}");
            assert.equal(formatAssertionValue({ a: { b: { c: { d: { e: 1 } } } } }), "{\"a\":{\"b\":{\"c\":{\"d\":[Object]}}}}", "while an object there is still cut");
        });

        it("should name a Map, Set or typed array of a class with no name of its own by what it is", () => {
            // Native classes: one compiled to ES5 cannot extend a built-in
            const AnonMap = new Function("return class extends Map {}")();
            const AnonBytes = new Function("return class extends Uint8Array {}")();
            assert.equal(formatAssertionValue(new AnonMap([ [ 1, 2 ] ])), "Map(1) {1 => 2}");
            assert.equal(formatAssertionValue(new AnonBytes([ 4 ])), "Uint8Array(1) [4]");
        });

        it("should write a bigint with its n, and negative zero with its sign", () => {
            assert.equal(formatAssertionValue(BigInt(10)), "10n");
            assert.equal(formatAssertionValue(-0), "-0");
            assert.equal(formatAssertionValue(0), "0");
            assert.notEqual(formatAssertionValue(BigInt(1)), formatAssertionValue(1), "so 1n and 1 do not read the same");
        });

        it("should write the rest of a value around a part it cannot read", () => {
            // A Map behind a proxy, as a reactive store's is, is no Map to Map's own getters
            const reactive = new Proxy(new Map([ [ 1, 2 ] ]), {});
            assert.equal(formatAssertionValue({ items: reactive, count: 3 }), "{\"items\":[Map],\"count\":3}");
            assert.equal(formatAssertionValue([ Object.create(Date.prototype), 1 ]), "[[Date],1]", "nor is an object made from Date.prototype a date");
        });

        it("should write a long string or key from no more of it than could be shown", () => {
            assert.equal(formatAssertionValue("y".repeat(1000000)).length, 1003);

            const key: any = {};
            key["k".repeat(1000000)] = 1;
            const text = formatAssertionValue(key);
            assert.equal(text.length, 1003);
            assert.isTrue(text.indexOf("{\"kkk") === 0);
        });

        it("should tell a hole in an array from an undefined that is there", () => {
            // eslint-disable-next-line no-sparse-arrays
            assert.equal(formatAssertionValue([ , 1 ]), "[<empty>,1]");
            assert.equal(formatAssertionValue([ undefined, 1 ]), "[undefined,1]");
        });

        it("should read a DOMException's name and message, which are its prototype's getters", () => {
            const g = globalThis as any;
            if (typeof g.DOMException !== "function") {
                return;
            }

            assert.equal(formatAssertionValue(new g.DOMException("the request was stopped", "AbortError")), "AbortError: the request was stopped");
        });

        it("should write a regular expression from RegExp's own getters, never one of the value's own", () => {
            let runs = 0;
            const re = /a+/g;
            [ "flags", "source", "global" ].forEach((name) => {
                Object.defineProperty(re, name, {
                    get: () => {
                        runs++;
                        return "x";
                    }
                });
            });

            assert.equal(formatAssertionValue(re), "/a+/g");
            assert.equal(runs, 0);
            assert.equal(formatAssertionValue(new RegExp("b", "imsuy")), "/b/imsuy");
        });

        it("should write a value from another window -- a test frame's, a worker's -- as it does one from this", () => {
            const other = vm.runInNewContext("({ date: new Date(0), map: new Map([[1, 2]]), set: new Set([3]), error: new TypeError('bad'), re: /a+/g, " +
                "view: new DataView(new ArrayBuffer(2)), bytes: new Uint8Array([4]), plain: { a: [ 1 ] } })");

            assert.equal(formatAssertionValue(other.date), "1970-01-01T00:00:00.000Z");
            assert.equal(formatAssertionValue(other.map), "Map(1) {1 => 2}");
            assert.equal(formatAssertionValue(other.set), "Set(1) {3}");
            assert.equal(formatAssertionValue(other.error), "TypeError: bad");
            assert.equal(formatAssertionValue(other.re), "/a+/g");
            assert.equal(formatAssertionValue(other.view), "DataView(2)");
            assert.equal(formatAssertionValue(other.bytes), "Uint8Array(1) [4]");
            assert.equal(formatAssertionValue(other.plain), "{\"a\":[1]}", "a plain object or array needs no name, whichever window made it");
        });
    });

    describe("getAssertionValues", () => {
        it("should read both values from a failed equality", () => {
            assert.deepEqual(getAssertionValues(thrownBy(() => assert.equal(1, 2))), { expected: "2", actual: "1" });
            assert.deepEqual(getAssertionValues(thrownBy(() => assert.deepEqual([ 1 ], [ 2 ]))), { expected: "[2]", actual: "[1]" });
        });

        it("should read only the value an assertion has", () => {
            assert.deepEqual(getAssertionValues(thrownBy(() => assert.isTrue(false))), { actual: "false" });
        });

        it("should read a symbol an assertion failed on, which failed every such test in the page when it threw", () => {
            assert.deepEqual(getAssertionValues(thrownBy(() => expect(Symbol()).is.iterable())), { actual: "Symbol()" });
            assert.deepEqual(getAssertionValues(thrownBy(() => assert.isExtensible(Symbol("s")))), { actual: "Symbol(s)" });
        });

        it("should have nothing, rather than throw, for an error of the test's own whose values throw", () => {
            const error = {
                get expected(): any {
                    throw new Error("no");
                }
            };

            assert.isNull(getAssertionValues(error));
        });

        it("should keep an undefined value beside a defined one", () => {
            assert.deepEqual(getAssertionValues({ expected: 2, actual: undefined }), { expected: "2", actual: "undefined" });
        });

        it("should read each value once, as an assertion error's own are getters", () => {
            let reads = 0;
            const error: any = {};
            [ "expected", "actual" ].forEach((name, idx) => {
                Object.defineProperty(error, name, {
                    get: () => {
                        reads++;
                        return idx;
                    }
                });
            });

            assert.deepEqual(getAssertionValues(error), { expected: "0", actual: "1" });
            assert.equal(reads, 2);
        });

        it("should have nothing for an error without values, or whose values were never set", () => {
            assert.isNull(getAssertionValues(new Error("thrown by the code under test")));
            assert.isNull(getAssertionValues(thrownBy(() => assert.fail("nope"))), "fail() has an actual, never set");
            assert.isNull(getAssertionValues({ actual: undefined, expected: undefined }));
            assert.isNull(getAssertionValues(null));
            assert.isNull(getAssertionValues("a string"));
        });
    });

    /*
     * What a failed assertion was doing, for the page's Details. The page reads a failure as its listener is
     * notified of it, when core gives the error's own wording, so it is written from the error's props.
     */
    describe("getAssertionDetail", () => {
        it("should describe a real failure from its props, and leave its message alone", () => {
            const error = thrownBy(() => assert.equal("a", "b"));

            assert.equal(getAssertionDetail(error), "running \"equal()\" with (\"a\") and props: {\"showDiff\":true,\"$exec\":\"equalsFunc\",\"expected\":\"b\"}");
            assert.equal(error.message, "expected \"a\" to equal \"b\" ::: running \"equal()\" with (\"a\") and props: {\"showDiff\":true,\"$exec\":\"equalsFunc\",\"expected\":\"b\"}");
        });

        it("should name the chain that ran the operation", () => {
            const error = thrownBy(() => expect([ 1, 2 ]).to.have.lengthOf(3));

            assert.match(getAssertionDetail(error), /^running "to->have->lengthOf\(\)" with \(\[1,2\]\) and props: /);
        });

        it("should join the operation path, adding the operation where the path does not end with it", () => {
            assert.equal(getAssertionDetail({ props: { operation: "equal()", opPath: [ "is", "equal()" ] } }), "running \"is->equal()\"");
            assert.equal(getAssertionDetail({ props: { operation: "equal()", opPath: [ "to", "be" ] } }), "running \"to->be->equal()\"");
            assert.equal(getAssertionDetail({ props: { operation: "equal()" } }), "running \"equal()\"");
            assert.equal(getAssertionDetail({ props: { opPath: [ "to", "be" ] } }), "running \"to->be\"");
        });

        it("should write an actual value that is falsy", () => {
            assert.equal(getAssertionDetail({ props: { operation: "isTrue()", actual: false } }), "running \"isTrue()\" with (false)");
            assert.equal(getAssertionDetail({ props: { operation: "equal()", actual: 0, expected: "" } }), "running \"equal()\" with (0) and props: {\"expected\":\"\"}");
        });

        it("should write props that name no operation as they are", () => {
            assert.equal(getAssertionDetail({ props: { actual: 1, expected: 2 } }), "{\"actual\":1,\"expected\":2}");
        });

        it("should never run a getter of the test's own", () => {
            let ran = false;
            const value = { get lazy() {
                ran = true;
                return 1;
            } };

            assert.equal(getAssertionDetail({ props: { operation: "equal()", actual: value } }), "running \"equal()\" with ({\"lazy\":[Getter]})");
            assert.isFalse(ran);
        });

        it("should never run a getter or toString of an error of the test's own", () => {
            const ran: string[] = [];
            const operation = { name: "op", toString: () => {
                ran.push("operation.toString");
                return "op";
            } };
            const step = { name: "step", toString: () => {
                ran.push("step.toString");
                return "step";
            } };
            const props = { operation: operation, opPath: [ "to", step ], get expected() {
                ran.push("expected");
                return 1;
            } };
            const propsGetter = { get props() {
                ran.push("props");
                return props;
            } };
            const expected = "running \"to->" + formatAssertionValue(step) + "->" + formatAssertionValue(operation) + "\" and props: {\"expected\":[Getter]}";

            assert.equal(getAssertionDetail(propsGetter), "");
            assert.equal(getAssertionDetail({ props: props }), expected);
            assert.deepEqual(ran, []);
        });

        it("should write no more of a huge operation or path than of a value", () => {
            const huge = new Array(2000001).join("a");
            assert.equal(getAssertionDetail({ props: { operation: huge } }), "running \"" + huge.substring(0, 1000) + "...\"");

            const longPath: string[] = [];
            for (let lp = 0; lp < 200000; lp++) {
                longPath.push("step");
            }

            const detail = getAssertionDetail({ props: { operation: "lengthOf()", opPath: longPath } });
            assert.isBelow(detail.length, 1200);
            assert.match(detail, /^running "step->step->.*->\.\.\.->lengthOf\(\)"$/);
        });

        it("should keep a prop called __proto__ as a prop", () => {
            const props = JSON.parse("{\"operation\":\"equal()\",\"__proto__\":{\"x\":1}}");

            assert.equal(getAssertionDetail({ props: props }), "running \"equal()\" and props: {\"__proto__\":{\"x\":1}}");
        });

        it("should be empty for an error without props, or one whose props throw", () => {
            const throwing = { get props(): any {
                throw new Error("no");
            } };
            // Props whose operation can be read, but whose keys cannot be listed
            const unlisted = new Proxy({ operation: "equal()" }, {
                ownKeys: () => {
                    throw new Error("no keys");
                }
            });

            assert.equal(getAssertionDetail(new Error("thrown")), "");
            assert.equal(getAssertionDetail(undefined), "");
            assert.equal(getAssertionDetail("text"), "");
            assert.equal(getAssertionDetail({ props: {} }), "");
            assert.equal(getAssertionDetail(throwing), "");
            assert.equal(getAssertionDetail({ props: unlisted }), "");
        });
    });

    describe("addAssertionValues", () => {
        it("should add the values and the detail an error has to the event, and return it", () => {
            const event = { kind: "assert" };

            const result = addAssertionValues(event, thrownBy(() => assert.equal("a", "b")));

            assert.equal(result, event);
            assert.deepEqual(event, {
                kind: "assert",
                expected: "\"b\"",
                actual: "\"a\"",
                detail: "running \"equal()\" with (\"a\") and props: {\"showDiff\":true,\"$exec\":\"equalsFunc\",\"expected\":\"b\"}"
            });
        });

        it("should add only what an error has, and leave the event alone for no error", () => {
            const onlyActual: any = addAssertionValues({ kind: "assert" }, thrownBy(() => assert.isTrue(false)));
            assert.equal(onlyActual.actual, "false");
            assert.isFalse("expected" in onlyActual);
            assert.match(onlyActual.detail, /^running "isTrue\(\)" with \(false\)/);

            assert.deepEqual(addAssertionValues({ kind: "assert" }, new Error("thrown")), { kind: "assert" });
            assert.deepEqual(addAssertionValues({ kind: "assert" }, undefined), { kind: "assert" });
        });
    });
});
