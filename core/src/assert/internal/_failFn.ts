/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2024 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { arrSlice, isStrictUndefined } from "@nevware21/ts-utils";
import { IAssertInstCore } from "../interface/IAssertInstCore";
import { getScopeContext } from "../scopeContext";
import { IAssertScope } from "../interface/IAssertScope";
import { MsgSource } from "../../types/MsgSource";
import { AssertionFailure } from "../assertionFailure";
import { AssertionFatal } from "../assertionFatal";
import { IScopeContext } from "../interface/IScopeContext";
import { _getGlobalScopeContext, useScope } from "../useScope";

function _setContext(context: IScopeContext, name: string, pos: number, theArgs: any[]): void {
    if (pos < theArgs.length && !isStrictUndefined(theArgs[pos])) {
        context.set(name, theArgs[pos]);
    }
}

/**
 * @internal
 * @ignore
 * The details of a failure asked for with fail() or fatal(). One asked of a chain or a scope is not an
 * operation of it: it is added to a copy of the chain's path, as the last one, so that the message says what
 * failed (` ::: running "fail()" with (5)`) as any other does, and the chain, which the caller may go on using,
 * is left as it was. One asked for by an operation while it runs -- an argument check, such as the one that
 * refuses `throws(null)` -- is that operation's failure, and names it alone, as in 0.1.8, unless nothing
 * names it, as for a function of the caller's own run with the scope's exec().
 * @param opRunning - Whether an operation of the context asked for it, while it ran.
 */
function _failDetails(context: IScopeContext, opName: string, opRunning: boolean): any {
    let details = context.getDetails();

    // assert.fail() and assert.fatal() are run as one
    if ((!opRunning || !details.operation) && details.operation !== opName) {
        let opPath: string[] = arrSlice(details.opPath || []);
        opPath.push(opName);
        details.opPath = opPath;
        details.operation = opName;
    }

    return details;
}

/**
 * @internal
 * @ignore
 * Generic failure that throws an {@link AssertionFailure} exception with the given
 * message and optional details which are obtained via the `getDetails` function.
 * @param actual - The actual value that was expected
 * @param expected - The expected value that was not found
 * @param failMsg - The message to display.
 * @param operator - The optional operator used in the comparison
 * @throws {@link AssertionFailure} always
 */
/*
 * function _fail(failMsg: MsgSource, details?: any): never;
 * function _fail(_actual: any, _expected: any, _failMsg?: MsgSource, _operator?: string): never;
 */
export function _failFn(ctx: IAssertInstCore | IAssertScope, theArgs: any[]): never {
    let len = theArgs.length;
    let details: any;
    let failMsg: MsgSource;
    let context = getScopeContext(ctx);


    if (len > 2) {
        // fail(actual: any, expected: any, failMsg?: MsgSource, operator?: string): never;
        failMsg = theArgs[2];
        _setContext(context, "actual", 0, theArgs);
        _setContext(context, "expected", 1, theArgs);
        _setContext(context, "operator", 3, theArgs);
    } else {
        // fail(evalMsg: MsgSource, details?: any): never;
        failMsg = len > 0 ? theArgs[0] : null;
        details = len > 1 ? theArgs[1] : undefined;
    }

    // An operation runs in its own context (see the scope's exec()), so this is one of its checks
    let opRunning = _getGlobalScopeContext() === context;
    context._$stackFn.push(_failFn);
    return useScope(context, () => {
        throw new AssertionFailure(context.getMessage(failMsg || context.opts.defAssertMsg || "assertion failure", true), details || _failDetails(context, "fail()", opRunning), context._$stackFn);
    });
}

export function _fatalFn(ctx: IAssertScope | IAssertInstCore, evalMsg: MsgSource, details?: any):never {
    let context = getScopeContext(ctx);

    // An operation runs in its own context (see the scope's exec()), so this is one of its checks
    let opRunning = _getGlobalScopeContext() === context;
    context._$stackFn.push(_fatalFn);
    return useScope(context, () => {
        throw new AssertionFatal(context.getMessage(evalMsg || context.opts.defFatalMsg || "fatal assertion failure", true), details || _failDetails(context, "fatal()", opRunning), context._$stackFn);
    });
}

