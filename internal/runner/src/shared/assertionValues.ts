/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import {
    asString, getInst, getKnownSymbol, hasSymbol, isArray, objDefineProp, objGetOwnPropertyDescriptor, objGetPrototypeOf, objHasOwnProperty, objIs, objToString, strSlice, WellKnownSymbols
} from "@nevware21/ts-utils";

/**
 * The expected and actual values of a failed assertion, as text the interactive page can show side by
 * side. Only the values the error carries are present.
 */
export interface IAssertionValues {
    expected?: string;
    actual?: string;

    /**
     * What the failed assertion was doing, from its error's `props` (see {@link getAssertionDetail}), for
     * the page's Details.
     */
    detail?: string;
}

// Long enough for a typical object, short enough that one huge value cannot swamp the page
const _MAX_VALUE_LENGTH = 1000;

// How many levels into nested objects and arrays a value is written before the rest reads [Object]
// or [Array]
const _MAX_DEPTH = 4;

// The prototypes a plain object and a plain array have, which need no class name written
const _OBJECT_PROTO = objGetPrototypeOf({});
const _ARRAY_PROTO = objGetPrototypeOf([]);

// The prototype every typed array's own extends, whose getters read one without running its own
const _TYPED_ARRAY_PROTO = objGetPrototypeOf(Uint8Array.prototype);

// Symbol.toStringTag, where there is one
const _TO_STRING_TAG = getKnownSymbol<symbol>(WellKnownSymbols.toStringTag);

function _limit(text: string): string {
    return text.length > _MAX_VALUE_LENGTH ? text.substring(0, _MAX_VALUE_LENGTH) + "..." : text;
}

/**
 * `text` quoted as JSON writes it, from no more of it than could be shown: a 50MB string costs a page
 * of text, not two copies of itself (and one near the engine's longest cannot make JSON throw).
 */
function _quote(text: string): string {
    return JSON.stringify(text.length > _MAX_VALUE_LENGTH ? text.substring(0, _MAX_VALUE_LENGTH + 1) : text);
}

/** `target`'s own property `key`, read without running a getter on it -- or undefined. */
function _ownProp(target: any, key: PropertyKey): PropertyDescriptor | undefined {
    try {
        return objGetOwnPropertyDescriptor(target, key);
    } catch (e) {
        // A proxy whose trap throws
        return undefined;
    }
}

/** A property as {@link _format} writes it: its value, or what kind of accessor it is. */
function _formatProp(desc: PropertyDescriptor | undefined, depth: number, seen: any[]): string {
    if (!desc) {
        return "undefined";
    }

    if (desc.get || desc.set) {
        return desc.get && desc.set ? "[Getter/Setter]" : (desc.get ? "[Getter]" : "[Setter]");
    }

    return _format(desc.value, depth, seen);
}

/**
 * Each entry `write` gives, joined by commas, ending in "..." where there are `more` than it wrote --
 * which there are once the text is already too long to show, so a huge value costs no more than a
 * page's worth of it.
 */
function _entries(count: number, write: (idx: number) => string, more?: boolean): string {
    var parts: string[] = [];
    var length = 0;
    for (var lp = 0; lp < count; lp++) {
        if (length > _MAX_VALUE_LENGTH) {
            more = true;
            break;
        }

        var part = write(lp);
        length += part.length + 1;
        parts.push(part);
    }

    if (more) {
        parts.push("...");
    }

    return parts.join(",");
}

/**
 * `value`'s own enumerable keys, kept only until there are more than the text could show -- so an
 * object with a million keys is not copied into a list in full to write the first hundred. (The
 * engine still gathers every key before the first, as it does for any for-in.)
 */
function _ownKeys(value: any): { keys: string[], more: boolean } {
    var keys: string[] = [];
    for (var key in value) {
        if (objHasOwnProperty(value, key)) {
            if (keys.length >= _MAX_VALUE_LENGTH) {
                return { keys: keys, more: true };
            }

            keys.push(key);
        }
    }

    return { keys: keys, more: false };
}

/** `getter`'s value for `target`, run from the built-in prototype `proto`, never from the value itself. */
function _builtIn(proto: any, getter: PropertyKey, target: any): any {
    var desc = objGetOwnPropertyDescriptor(proto, getter);

    return desc && desc.get ? desc.get.call(target) : undefined;
}

/**
 * The name of the class that made `value`, read from its prototype's own `constructor` and that
 * constructor's own `name`, without running a getter on either -- or "" for a plain object or array,
 * which needs none.
 */
function _className(value: any): string {
    try {
        var proto = objGetPrototypeOf(value);
        if (!proto || proto === _OBJECT_PROTO || proto === _ARRAY_PROTO) {
            return "";
        }

        var ctor = _ownProp(proto, "constructor");
        var name = ctor && typeof ctor.value === "function" ? _ownProp(ctor.value, "name") : undefined;
        var text = name && typeof name.value === "string" ? name.value : "";

        // A plain object or array from another window -- a test frame's, a worker's -- needs none either
        return text === "Object" || text === "Array" ? "" : text;
    } catch (e) {
        return "";
    }
}

/** The property `key` of `value` or its prototypes, as an Error's `name` is, without running a getter -- or undefined. */
function _findProp(value: any, key: PropertyKey): PropertyDescriptor | undefined {
    for (var target = value, depth = 0; target && depth < 20; depth++) {
        var desc = _ownProp(target, key);
        if (desc) {
            return desc;
        }

        var next = objGetPrototypeOf(target);
        if (next === target) {
            break;
        }

        target = next;
    }

    return undefined;
}

/** A data property `key` of `value` or its prototypes, without running a getter: an accessor's is undefined. */
function _dataProp(value: any, key: PropertyKey): any {
    var desc = _findProp(value, key);

    return desc && "value" in desc ? desc.value : undefined;
}

/**
 * The built-in kind of `value` -- "Date", "Map", "Uint8Array" -- whichever window made it, as
 * `instanceof` cannot tell for a value from a test frame or a worker; or "" where finding out would
 * run a Symbol.toStringTag getter of the value's own.
 */
function _tag(value: any): string {
    var desc = _TO_STRING_TAG ? _findProp(value, _TO_STRING_TAG) : undefined;
    if (desc && !("value" in desc)) {
        return "";
    }

    return strSlice(objToString(value), 8, -1);
}

// The built-in valueOf of each kind a primitive can be boxed as, taken as this loads -- never the
// box's own, nor one a test has since put on the prototype
const _BOXED_VALUE_OF: { [tag: string]: (() => any) | undefined } = {
    Number: Number.prototype.valueOf,
    String: String.prototype.valueOf,
    Boolean: Boolean.prototype.valueOf,
    BigInt: getInst<any>("BigInt") ? getInst<any>("BigInt").prototype.valueOf : undefined,
    Symbol: hasSymbol() ? Symbol.prototype.valueOf : undefined
};

/**
 * A boxed primitive's value -- `new Number(5)`'s 5 -- or null for anything else, a value whose tag
 * claims a kind it is not (for which the built-in throws) included.
 */
function _boxedValue(value: any, tag: string): { value: any } | null {
    var valueOf = objHasOwnProperty(_BOXED_VALUE_OF, tag) ? _BOXED_VALUE_OF[tag] : undefined;
    if (!valueOf) {
        return null;
    }

    try {
        return { value: valueOf.call(value) };
    } catch (e) {
        return null;
    }
}

// Each flag and the RegExp getter that reads it, in the order a RegExp is written with them
const _REGEXP_FLAGS = [
    [ "d", "hasIndices" ], [ "g", "global" ], [ "i", "ignoreCase" ], [ "m", "multiline" ],
    [ "s", "dotAll" ], [ "u", "unicode" ], [ "v", "unicodeSets" ], [ "y", "sticky" ]
];

/**
 * A RegExp as it is written, from RegExp's own getters alone -- never a subclass's `flags` or
 * `source`. An engine without a getter for a flag has no such flag either.
 */
function _regExpText(value: any): string {
    var flags = "";
    for (var lp = 0; lp < _REGEXP_FLAGS.length; lp++) {
        if (_builtIn(RegExp.prototype, _REGEXP_FLAGS[lp][1], value)) {
            flags += _REGEXP_FLAGS[lp][0];
        }
    }

    return "/" + _builtIn(RegExp.prototype, "source", value) + "/" + flags;
}

/**
 * Formats one value, and all inside it. A part that cannot be read -- a reactive Map behind a proxy
 * that is not a Map to Map's own getters, an object made from Date.prototype that holds no date --
 * reads [its class] while the rest of the value is still written around it.
 */
function _format(value: any, depth: number, seen: any[]): string {
    try {
        return _formatValue(value, depth, seen);
    } catch (e) {
        return "[" + (_className(value) || "object") + "]";
    }
}

function _formatValue(value: any, depth: number, seen: any[]): string {
    var type = typeof value;
    if (type === "string") {
        return _quote(value);
    }

    if (type === "symbol") {
        // Explicitly, as Symbol(...) concatenated into a string throws
        return asString(value);
    }

    if (type === "bigint") {
        return asString(value) + "n";
    }

    if (type === "number") {
        return objIs(value, -0) ? "-0" : asString(value);
    }

    if (value === null || value === undefined || type === "boolean") {
        return String(value);
    }

    if (type === "function") {
        var name = _ownProp(value, "name");
        return "[Function" + (name && typeof name.value === "string" && name.value ? ": " + name.value : "") + "]";
    }

    if (seen.indexOf(value) !== -1) {
        return "[Circular]";
    }

    var tag = _tag(value);
    if (value instanceof Date || tag === "Date") {
        var time = Date.prototype.getTime.call(value);
        return time === time ? Date.prototype.toISOString.call(value) : "Invalid Date";
    }

    if (value instanceof RegExp || tag === "RegExp") {
        return _regExpText(value);
    }

    // A DOMException's name and message are the built-in getters on its prototype, run as its own
    if (typeof DOMException === "function" && value instanceof DOMException) {
        var domMessage = _builtIn(DOMException.prototype, "message", value);
        return _builtIn(DOMException.prototype, "name", value) + (domMessage ? ": " + domMessage : "");
    }

    if (value instanceof Error || tag === "Error") {
        var errorName = _dataProp(value, "name");
        var message = _ownProp(value, "message");
        return (typeof errorName === "string" ? errorName : "Error") + (message && typeof message.value === "string" && message.value ? ": " + message.value : "");
    }

    var boxed = _boxedValue(value, tag);
    if (boxed) {
        return "[" + tag + ": " + _format(boxed.value, depth, seen) + "]";
    }

    var isList = isArray(value);
    if (depth >= _MAX_DEPTH) {
        return isList ? "[Array]" : "[Object]";
    }

    var inner = seen.concat([ value ]);
    var className = _className(value);
    var prefix = className ? className + " " : "";

    if (value instanceof Map || value instanceof Set || tag === "Map" || tag === "Set") {
        var isMap = value instanceof Map || tag === "Map";
        var size = _builtIn(isMap ? Map.prototype : Set.prototype, "size", value);
        var iterator = isMap ? Map.prototype.entries.call(value) : Set.prototype.values.call(value);
        return (className || (isMap ? "Map" : "Set")) + "(" + size + ") {" + _entries(size, function() {
            var step = iterator.next().value;
            return isMap ? _format(step[0], depth + 1, inner) + " => " + _format(step[1], depth + 1, inner) : _format(step, depth + 1, inner);
        }) + "}";
    }

    if (value instanceof ArrayBuffer || tag === "ArrayBuffer") {
        return (className || tag) + "(" + _builtIn(ArrayBuffer.prototype, "byteLength", value) + ")";
    }

    if (ArrayBuffer.isView(value)) {
        if (value instanceof DataView || tag === "DataView") {
            return (className || tag) + "(" + _builtIn(DataView.prototype, "byteLength", value) + ")";
        }

        // A typed array's elements are plain numbers (or bigints): read by index, never listed as keys
        var length = _builtIn(_TYPED_ARRAY_PROTO, "length", value);
        var typedName = _TO_STRING_TAG ? _builtIn(_TYPED_ARRAY_PROTO, _TO_STRING_TAG, value) : "";
        return (className || typedName || tag) + "(" + length + ") [" + _entries(length, function(idx) {
            return _format((value as any)[idx], depth + 1, inner);
        }) + "]";
    }

    if (isList) {
        return prefix + "[" + _entries(value.length, function(idx) {
            // A hole is told apart from an undefined that is there: [ , 1] is not [undefined, 1]
            var desc = _ownProp(value, String(idx));
            return desc ? _formatProp(desc, depth + 1, inner) : "<empty>";
        }) + "]";
    }

    var own = _ownKeys(value);
    return prefix + "{" + _entries(own.keys.length, function(idx) {
        return _quote(own.keys[idx]) + ":" + _formatProp(_ownProp(value, own.keys[idx]), depth + 1, inner);
    }, own.more) + "}";
}

/**
 * A value as it reads in code: strings quoted, numbers, booleans, symbols and the like as written, and
 * objects and arrays in JSON's shape. It runs nothing of the value's own -- no getter (an accessor
 * reads [Getter]), no toJSON, no toString -- only a proxy's traps, which any look at a proxy runs,
 * and never throws: it runs inside the assertion it describes, which must fail with its own error, and
 * leave the test's values as they were.
 */
export function formatAssertionValue(value: any): string {
    try {
        return _limit(_format(value, 0, []));
    } catch (e) {
        // A revoked proxy, or one whose traps throw
        return "[object]";
    }
}

/**
 * The expected and actual values a failed assertion's error carries, formatted for display, or `null`
 * when it carries neither -- as with an error the code under test threw rather than an assertion. An
 * error whose values are all `undefined` carries nothing worth showing either: `assert.fail()` has an
 * `actual`, but it is never set.
 */
export function getAssertionValues(error: any): IAssertionValues | null {
    try {
        if (!error || typeof error !== "object") {
            return null;
        }

        // Each read once: an assertion error's own are getters (core's AssertionError keeps them so)
        var hasExpected = "expected" in error;
        var hasActual = "actual" in error;
        var expected = hasExpected ? error.expected : undefined;
        var actual = hasActual ? error.actual : undefined;
        if (expected === undefined && actual === undefined) {
            return null;
        }

        var values: IAssertionValues = {};
        if (hasExpected) {
            values.expected = formatAssertionValue(expected);
        }

        if (hasActual) {
            values.actual = formatAssertionValue(actual);
        }

        return values;
    } catch (e) {
        // An error object of the test's own whose properties throw: there is still its message
        return null;
    }
}

/**
 * One step of an operation's path, from its property descriptor: a string as it is, anything else as the
 * values are written (so a getter reads [Getter] rather than running), and either no longer than a value.
 */
function _pathStep(desc: PropertyDescriptor | undefined): string {
    if (desc && "value" in desc && typeof desc.value === "string") {
        return _limit(desc.value);
    }

    return _limit(_formatProp(desc, 0, []));
}

/**
 * The operation an assertion error's `props` name, as the path of the chain that ran it: `to->have->lengthOf()`
 * from `opPath: ["to", "have"]` (or `["to", "have", "lengthOf()"]`) and `operation: "lengthOf()"`. A path
 * longer than a value could be ends in "..." before the operation.
 */
function _operationPath(operation: string, opPath: any): string {
    if (!isArray(opPath)) {
        return operation || (opPath !== undefined ? formatAssertionValue(opPath) : "");
    }

    var parts: string[] = [];
    var length = 0;
    var count = opPath.length;
    for (var idx = 0; idx < count; idx++) {
        if (length > _MAX_VALUE_LENGTH) {
            parts.push("...");
            break;
        }

        var part = _pathStep(_ownProp(opPath, String(idx)));
        length += part.length + 2;
        parts.push(part);
    }

    if (operation && parts[parts.length - 1] !== operation) {
        parts.push(operation);
    }

    return parts.join("->");
}

/**
 * What a failed assertion was doing, from the `props` its error carries: the operation's path, the actual
 * value and the rest of its props, as `running "to->have->lengthOf()" with ([1,2]) and props: {...}` -- or
 * `""` for an error that carries none, as with one the code under test threw. Everything is read from its
 * property descriptors (core's are plain data properties) and written as the values are, so nothing of the
 * test's own runs -- a getter on an error of its own reads [Getter] -- and no part is longer than a value.
 * An assertion failure's message ends with this too (` ::: running ...`), with its values at their full
 * length: this is the copy the page folds under Details, kept to a length that cannot swamp it.
 */
export function getAssertionDetail(error: any): string {
    try {
        var props = error && typeof error === "object" ? _dataProp(error, "props") : null;
        if (!props || typeof props !== "object") {
            return "";
        }

        var opDesc = _ownProp(props, "operation");
        var operation = opDesc && "value" in opDesc && opDesc.value ? _pathStep(opDesc) : "";
        var opPath = _dataProp(props, "opPath");
        var hasOp = !!operation || isArray(opPath);

        // The rest of the props as copies of their descriptors, so an accessor is written as [Getter], and a
        // key such as "__proto__" stays a key rather than setting the copy's prototype
        var rest: any = {};
        var hasRest = false;
        var keys = _ownKeys(props).keys;
        for (var idx = 0; idx < keys.length; idx++) {
            var key = keys[idx];
            if (!hasOp || (key !== "operation" && key !== "opPath" && key !== "actual")) {
                var desc = _ownProp(props, key);
                if (desc) {
                    desc.enumerable = true;
                    desc.configurable = true;
                    objDefineProp(rest, key, desc);
                    hasRest = true;
                }
            }
        }

        if (!hasOp) {
            return hasRest ? formatAssertionValue(rest) : "";
        }

        var detail = "running \"" + _operationPath(operation, opPath) + "\"";
        var actualDesc = _ownProp(props, "actual");
        if (actualDesc) {
            detail += " with (" + _limit(_formatProp(actualDesc, 0, [])) + ")";
        }

        if (hasRest) {
            detail += " and props: " + formatAssertionValue(rest);
        }

        return detail;
    } catch (e) {
        // An error object of the test's own whose props cannot be read: there is still its message
        return "";
    }
}

/**
 * Adds the values a failed assertion's `error` carries (see {@link getAssertionValues}), and what it was
 * doing (see {@link getAssertionDetail}), to the assert event the test frame or worker sends the page, and
 * returns the event.
 */
export function addAssertionValues<T>(event: T, error: any): T & IAssertionValues {
    var target: any = event;
    var values = getAssertionValues(error);
    if (values && values.expected !== undefined) {
        target.expected = values.expected;
    }

    if (values && values.actual !== undefined) {
        target.actual = values.actual;
    }

    var detail = getAssertionDetail(error);
    if (detail) {
        target.detail = detail;
    }

    return target;
}
