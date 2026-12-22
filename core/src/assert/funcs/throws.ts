/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2024-2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { isError, isFunction, isObject, isRegExp, isStrictNullOrUndefined, isString, strIndexOf } from "@nevware21/ts-utils";
import { MsgSource } from "../../types/MsgSource";
import { IAssertScope } from "../interface/IAssertScope";
import { IScopeContext } from "../interface/IScopeContext";

const enum eMatchError {
    Nothing = 0x00,
    ErrorInstance = 0x01,
    ErrorType = 0x02,
    MessageContains = 0x10,
    MessageMatches = 0x20,
    MessageEquals = 0x30
}

 interface IErrorMatch {
    result: boolean;
    errorLike?: ErrorConstructor | Error;
    matchError: eMatchError;
}

const cErrorFnErrors: { [key: number]: MsgSource } = {
    [eMatchError.Nothing]: "expected {value} to be an Error instance",
    [eMatchError.ErrorInstance]: "expected {error} to be an instance of {errorLike}",
    [eMatchError.ErrorType]: "expected {error} to be of {errorLike} type"
};

const cThrowsErrors: { [key: number]: MsgSource | null } = {
    [eMatchError.Nothing]: null,
    [eMatchError.ErrorInstance]: "expected {function} to throw a {errorLike} instance but {error} was thrown",
    [eMatchError.ErrorType]: "expected {function} to throw an error of type {errorLike} but threw {error}",
    [eMatchError.MessageContains]: "expected {function} to throw an error with a message containing {msgMatch} but it was {message}",
    [eMatchError.MessageMatches]: "expected {function} to throw an error with a message matching {msgMatch} but it was {message}",
    [eMatchError.MessageEquals]: "expected {function} to throw an error with a message equal to {msgMatch} but it was {message}",
    [eMatchError.ErrorInstance | eMatchError.MessageContains]: "expected {function} to throw a {errorLike} instance with a message containing {msgMatch} but {error} was thrown",
    [eMatchError.ErrorInstance | eMatchError.MessageMatches]: "expected {function} to throw a {errorLike} instance with a message matching {msgMatch} but {error} was thrown",
    [eMatchError.ErrorInstance | eMatchError.MessageEquals]: "expected {function} to throw a {errorLike} instance with a message equal to {msgMatch} but {error} was thrown",
    [eMatchError.ErrorType | eMatchError.MessageContains]: "expected {function} to throw an error of type {errorLike} with a message containing {msgMatch} but {error} was thrown",
    [eMatchError.ErrorType | eMatchError.MessageMatches]: "expected {function} to throw an error of type {errorLike} with a message matching {msgMatch} but {error} was thrown",
    [eMatchError.ErrorType | eMatchError.MessageEquals]: "expected {function} to throw an error of type {errorLike} with a message equal to {msgMatch} but {error} was thrown"
};

const cRejectsErrors: { [key: number]: MsgSource | null } = {
    [eMatchError.Nothing]: null,
    [eMatchError.ErrorInstance]: "expected {asyncFn} to reject with a {errorLike} instance but it rejected with {error}",
    [eMatchError.ErrorType]: "expected {asyncFn} to reject with an error of type {errorLike} but it rejected with {error}",
    [eMatchError.MessageContains]: "expected {asyncFn} to reject with a message containing {msgMatch} but it was {message}",
    [eMatchError.MessageMatches]: "expected {asyncFn} to reject with a message matching {msgMatch} but it was {message}",
    [eMatchError.MessageEquals]: "expected {asyncFn} to reject with a message equal to {msgMatch} but it was {message}",
    [eMatchError.ErrorInstance | eMatchError.MessageContains]: "expected {asyncFn} to reject with a {errorLike} instance with a message containing {msgMatch} but it rejected with {error}",
    [eMatchError.ErrorInstance | eMatchError.MessageMatches]: "expected {asyncFn} to reject with a {errorLike} instance with a message matching {msgMatch} but it rejected with {error}",
    [eMatchError.ErrorInstance | eMatchError.MessageEquals]: "expected {asyncFn} to reject with a {errorLike} instance with a message equal to {msgMatch} but it rejected with {error}",
    [eMatchError.ErrorType | eMatchError.MessageContains]: "expected {asyncFn} to reject with an error of type {errorLike} with a message containing {msgMatch} but it rejected with {error}",
    [eMatchError.ErrorType | eMatchError.MessageMatches]: "expected {asyncFn} to reject with an error of type {errorLike} with a message matching {msgMatch} but it rejected with {error}",
    [eMatchError.ErrorType | eMatchError.MessageEquals]: "expected {asyncFn} to reject with an error of type {errorLike} with a message equal to {msgMatch} but it rejected with {error}"
};

function _isError(value: any): value is Error {
    return isError(value) || (value && value instanceof Error);
}

export function throwsFunc<R>(this: IAssertScope, errorLike?: ErrorConstructor | Error | string | RegExp, msgMatch?: string | RegExp, evalMsg?: MsgSource): R {
    let scope = this;
    let context = scope.context;
    let value = context.value;

    // Make sure that the value is a function
    if (!isFunction(value)) {
        scope.fatal("expected {value} to be a function");
    }

    let criteria = _readCriteria(context, arguments.length, errorLike, msgMatch, evalMsg);

    let result: any = null;
    try {
        result = value();
    } catch (e) {
        return _evalCaught(scope, value, e, criteria);
    }

    // If we get here, then the function did not throw an error
    // Running through the context will throw an error unless
    // the context was negated like (not.throws(...))
    context.eval(false, criteria.msg || "expected {value} to throw an error");

    // If the context was not negated, then we need to throw an error and we would not get here
    return scope.newScope(result).that;
}

/**
 * The criteria that `throws()` and `rejects()` examine an error with, as {@link _readCriteria} reads them.
 * @internal
 * @since 0.2.0
 */
export interface _ICaughtCriteria {
    /**
     * The error instance or constructor the error must match, or null for any error.
     */
    e: ErrorConstructor | Error;

    /**
     * The message string or RegExp the error's message must match, if any.
     */
    m: string | RegExp;

    /**
     * The message to display in place of the description when the assertion fails, if any.
     */
    msg: MsgSource;
}

/**
 * Reads the arguments that `throws()` and `rejects()` are given: `(errorLike?, msgMatch?, evalMsg?)`, or
 * `(msgMatch, evalMsg?)` when the first is a string or a RegExp. When the first is null or missing and there
 * are exactly two, the second is, as in 0.1.8, both the message and what the error's message must match. The
 * criteria are set on the context, so that a failure's message and details describe them.
 * @internal
 * @param context - The context of the assertion examining the error.
 * @param argCount - The number of arguments the assertion's scope function was given.
 * @param errorLike - The first argument: an error instance or constructor, or the message string or RegExp.
 * @param msgMatch - The second argument: the message string or RegExp, or the message when the first is a
 * string or a RegExp.
 * @param evalMsg - The third argument: the message to display in place of the description.
 * @returns The criteria to examine the error with.
 * @since 0.2.0
 */
export function _readCriteria(context: IScopeContext, argCount: number, errorLike?: ErrorConstructor | Error | string | RegExp, msgMatch?: string | RegExp, evalMsg?: MsgSource): _ICaughtCriteria {
    let theMsg = evalMsg;

    if (isString(errorLike) || isRegExp(errorLike)) {
        // Looks like (msgMatch: string | RegExp, evalMsg?: MsgSource)
        if (argCount === 2) {
            // If there are only two arguments, then the second argument is the message
            theMsg = msgMatch as MsgSource;
        }

        msgMatch = errorLike;
        errorLike = null;
    } else if (errorLike) {
        // Looks like (errorLike: Error | ErrorConstructor, msgMatch?: string | RegExp, evalMsg?: MsgSource)
        context.set("errorLike", errorLike);
    } else {
        // Looks like (errorLike: null, msgMatch?: string | RegExp, evalMsg?: MsgSource)
        errorLike = null;
        if (argCount === 2) {
            // If there are only two arguments, then (as in 0.1.8) the second argument is also the message,
            // while still being what the error's message must match
            theMsg = msgMatch as MsgSource;
        }
    }

    if (!isStrictNullOrUndefined(msgMatch)) {
        context.set("msgMatch", msgMatch);
    }

    return {
        e: errorLike as ErrorConstructor | Error,
        m: msgMatch,
        msg: theMsg
    };
}

/**
 * Evaluates whether an error -- one that a function threw, or the reason a promise rejected with -- matches
 * the criteria, in a new scope whose value is the error, as `throws()` and `rejects()` both examine one.
 * The message describes the criteria it did not match, and names the target as `{function}` for a throw or
 * `{asyncFn}` for a rejection.
 * @internal
 * @param scope - The assert scope of the assertion examining the error.
 * @param target - The function that threw, or the promise (or the function returning it) that rejected.
 * @param caught - The error that was thrown, or the reason the promise rejected with.
 * @param criteria - The criteria to examine the error with, from {@link _readCriteria}.
 * @param rejected - True when `caught` is the reason a promise rejected with, rather than a thrown error.
 * @returns The new scope's {@link IAssertScope.that} object, whose value is the error.
 * @since 0.2.0
 */
export function _evalCaught<R>(scope: IAssertScope, target: any, caught: any, criteria: _ICaughtCriteria, rejected?: boolean): R {
    let newScope = scope.newScope(caught);
    let newContext = newScope.context;
    newContext.set(rejected ? "asyncFn" : "function", target);
    newContext.set("error", caught);
    newContext.set("message", _isError(caught) ? caught.message : caught);

    let errorLikeResult = _isErrorLikeCompatible(caught, criteria.e);
    let msgResult = _isErrorMessageCompatible(caught, criteria.m);
    let matchError = errorLikeResult.matchError | msgResult.matchError;

    let combinedMsg = rejected ?
        (cRejectsErrors[matchError] || "expected {asyncFn} to reject but it rejected with {error}") :
        (cThrowsErrors[matchError] || "expected {function} to throw an error but {error} was thrown");

    newContext.eval(errorLikeResult.result && msgResult.result, criteria.msg || combinedMsg, caught);

    return newScope.that;
}

/**
 * Checks if the current value an error and optionally compares it to the expected error
 * @param this - The current {@link IAssertScope} object
 * @param errorLike - The error or error constructor to compare the value to
 * @param evalMsg - The message to display if the value is not an error
 * @returns The current {@link IAssertScope.that} (`this`) object
 */
export function isErrorFunc<R>(this: IAssertScope, errorLike?: ErrorConstructor | Error, evalMsg?: MsgSource): R {
    let context = this.context;
    let errorValue = context.value;

    if (errorLike) {
        context.set("errorLike", errorLike);
    }

    context.set("error", errorValue);

    if (errorLike) {
        let errorLikeResult = _isErrorLikeCompatible(errorValue, errorLike);

        context.eval(errorLikeResult.result, evalMsg || cErrorFnErrors[errorLikeResult.matchError] || cErrorFnErrors[eMatchError.Nothing]);
    } else {
        context.eval(_isError(errorValue), evalMsg || cErrorFnErrors[eMatchError.Nothing]);
    }

    return this.that;
}

function _isErrorLikeCompatible(errorValue: any, errorLike: ErrorConstructor | Error): IErrorMatch {
    let errError: Error = null;
    let errType: ErrorConstructor = null;

    if (errorLike) {
        if (_isError(errorLike)) {
            // Looks like throws(errorLike: Error, msgMatch?: string | RegExp, evalMsg?: MsgSource)
            errError = errorLike;
        } else {
            // Looks like throws(errorLike: ErrorConstructor, msgMatch?: string | RegExp, evalMsg?: MsgSource)
            errType = errorLike;
        }

        if (_isError(errError)) {
            // The error is an Error instance, so compare the constructors of the error and the value
            return {
                result: errorValue && (errorValue.constructor instanceof errError.constructor || errorValue instanceof errError.constructor),
                errorLike: errorLike,
                matchError: eMatchError.ErrorInstance
            };
        }

        if ((isObject(errType) || isFunction(errType)) && "constructor" in errType) {
            // The error is a constructor, so check if the value is an instance of the error
            return {
                result: errorValue && (errorValue.constructor === errType || errorValue instanceof errType),
                errorLike: errorLike,
                matchError: eMatchError.ErrorType
            };
            //, evalMsg || "expected {value} to be of {errorLike} type.");
        }

        return {
            result: errorValue instanceof errType,
            errorLike: errorLike,
            matchError: eMatchError.ErrorType
        };
    }

    // We where not given a specific error to compare to, so just check if the value is an error
    return {
        result: true,
        matchError: eMatchError.Nothing
    };
    //, evalMsg || "expected {value} to be an Error instance");
}

function _isErrorMessageCompatible(errorValue: Error, msgMatch: string | RegExp): IErrorMatch {
    let message = _isError(errorValue) ? errorValue.message : errorValue;
    if (isString(msgMatch)) {
        // A missing message (a thrown or rejected null or undefined) contains nothing, and cannot be searched
        return {
            result: !isStrictNullOrUndefined(message) && (message == msgMatch || strIndexOf(message, msgMatch) >= 0),
            matchError: eMatchError.MessageContains
        };
    }

    if (isRegExp(msgMatch)) {
        return {
            result: msgMatch.test(message),
            matchError: eMatchError.MessageMatches
        };
    }

    if (msgMatch) {
        return {
            result: msgMatch == message,
            matchError: eMatchError.MessageEquals
        };
    }

    return {
        result: true,
        matchError: eMatchError.Nothing
    };
}
