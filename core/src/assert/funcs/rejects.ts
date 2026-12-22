/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { isFunction, isPromiseLike } from "@nevware21/ts-utils";
import { createPromise } from "@nevware21/ts-async";
import { MsgSource } from "../../types/MsgSource";
import { IAssertScope } from "../interface/IAssertScope";
import { useScope } from "../useScope";
import { _evalCaught, _readCriteria } from "./throws";

/**
 * Asserts that the target promise (or the promise returned by calling the target function) is rejected,
 * optionally with an error matching the `errorLike` / `msgMatch` criteria (the same as `throws`).
 * When negated (`doesNotReject`) it asserts that the promise is not rejected (or, if criteria are
 * supplied, is not rejected with a matching error).
 * Returns a promise that must be awaited.
 *
 * @since 0.2.0
 * @param this - The assert scope.
 * @param errorLike - The error, error constructor, message string or RegExp the rejection must match.
 * @param msgMatch - The message string or RegExp the rejection must match.
 * @param evalMsg - The message to display if the assertion fails.
 * @returns A promise resolving to the assert instance.
 */
export function rejectsFunc<R>(this: IAssertScope, errorLike?: ErrorConstructor | Error | string | RegExp, msgMatch?: string | RegExp, evalMsg?: MsgSource): R {
    let scope = this;
    let context = scope.context;
    let value = context.value;

    if (!isFunction(value) && !isPromiseLike(value)) {
        scope.fatal("expected {value} to be a function or a Promise");
    }

    let criteria = _readCriteria(context, arguments.length, errorLike, msgMatch, evalMsg);

    return createPromise<any>((resolve, reject) => {
        // A synchronous throw from the function rejects the returned promise with that error
        let thePromise: PromiseLike<any> = isFunction(value) ? value() : value;
        if (!isPromiseLike(thePromise)) {
            scope.fatal("expected {value} to return a Promise");
        }

        // Each outcome is evaluated inside the scope of the assertion it evaluates, as `throws()` is (see
        // `_exec`), so that a failure raised here says what the assertion was doing, as one of `throws()`
        // does. A callback runs once the assertion's own scope has finished, so without this the message
        // would depend on whether the promise calls it synchronously.
        thePromise.then(function (result) {
            try {
                useScope(context, () => {
                    // Running through the context will throw unless negated (doesNotReject)
                    context.eval(false, criteria.msg || "expected {value} to reject");
                });
                resolve(scope.newScope(result).that as any);
            } catch (e) {
                reject(e);
            }
        }, function (reason) {
            try {
                // Examined with the criteria `throws()` uses, and described as a rejection of the value given
                resolve(useScope(context, () => _evalCaught<any>(scope, value, reason, criteria, true)));
            } catch (e) {
                reject(e);
            }
        });
    }) as any;
}
