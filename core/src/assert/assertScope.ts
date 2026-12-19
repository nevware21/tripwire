/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2024-2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { arrSlice, newSymbol, objCreate, objDefine, objIsExtensible } from "@nevware21/ts-utils";
import { IAssertScope } from "./interface/IAssertScope";
import { _addAssertInstFuncs } from "./internal/_addAssertInstFuncs";
import { IScopeFn } from "./interface/IScopeFuncs";
import { AssertInstHandlers } from "./interface/IAssertInstHandlers";
import { _createLazyInstHandler, _createOpInst, _setAssertScope, _tagAssertInst } from "./internal/_instCreator";
import { _getEmptyAssertProto } from "./internal/_AssertInstCore";
import { _tripwireAssertHandlers } from "./internal/_tripwireInst";
import { _failFn, _fatalFn } from "./internal/_failFn";
import { useScope } from "./useScope";
import { MsgSource } from "../types/MsgSource";
import { AssertScopeFuncDefs } from "./interface/IAssertScopeFuncDef";
import { IScopeContext, IScopeContextOverrides } from "./interface/IScopeContext";
import { EXEC } from "../internal/const";
import { IConfig } from "../interfaces/IConfig";
import { createContext } from "./scopeContext";


/**
 * Creates a new AssertScope instance with the given context and optional handler creator, when
 * no handler creator is provided the default tripwire handler creator is used.
 * @param context - The context for the scope.
 * @param handlerCreator - The optional handler creator to use for creating the instance handlers.
 * @returns The new AssertScope instance.
 * @group Scope
 * @since 0.1.0
 */
const _opProtoTag = /* #__PURE__ */ newSymbol("@nevware21/tripwire#opProto");

/**
 * Returns the prototype shared by every operation instance created for the given `funcs` definition
 * table, creating (and caching it on the table itself) the first time the table is seen. The operation
 * getters resolve their scope from the instance they are invoked on, so they only need to be created
 * once per table rather than for every instance -- which previously cost 30 to 50 getters and property
 * definitions for each `.to`, `.be`, `.is`, `.deep` (etc.) step of an assertion chain. Each instance
 * still owns its operations, as before: it is given the prototype's getters as its own properties (see
 * `_createOpInst`).
 *
 * The table is bound the first time it is used: a definition changed or added afterwards is not seen by
 * later operations, so a table passed to `createOperation` is treated as immutable from then on. A frozen,
 * sealed or otherwise non-extensible table cannot carry the cache, so it gets a fresh prototype per call --
 * the cost it had before the cache existed -- rather than a TypeError from defining the cache property.
 * @internal
 */
function _getOpProto<T>(funcs: AssertScopeFuncDefs<T>, internalErrorStackStart: Function): any {
    let proto = (funcs as any)[_opProtoTag];
    if (!proto) {
        proto = objCreate(_getEmptyAssertProto());
        _tagAssertInst(proto);
        _addAssertInstFuncs(proto, funcs, false, internalErrorStackStart);
        if (objIsExtensible(funcs)) {
            objDefine(funcs as any, _opProtoTag, {
                v: proto,
                e: false
            });
        }
    }

    return proto;
}

export function createAssertScope(context: IScopeContext, handlerCreator?: AssertInstHandlers): IAssertScope {
    let _context: IScopeContext = context;
    let creators = _createLazyInstHandler(handlerCreator || _tripwireAssertHandlers);
    // The shared prototype fast path derives from the default empty instance, so it is only used when
    // the default instance handlers are in effect.
    let _useSharedProto = !handlerCreator || handlerCreator === _tripwireAssertHandlers;

    let theScope: IAssertScope = {
        context: _context,
        that: null,
        newScope: newScope,
        newInst: newInst,
        newEmptyInst: newEmptyInst,
        updateCtx: updateCtx,
        exec: _exec,
        fail: fail,
        fatal: fatal,
        createOperation: createOperation
    };

    // Define context as a value property (not getter) - fast reads, controlled writes
    // w: false makes it readonly to external callers
    objDefine(theScope, "context", {
        v: _context,
        w: false
    });

    function newScope<V>(value?: V, isolated?: boolean): IAssertScope {
        if (arguments.length === 0) {
            // No value provided so use the current value
            value = _context.value;
        }

        if (isolated) {
            // A root context of its own rather than a child: a child proxies eval, the messages and
            // every recorded value back up this chain, so a `not`, `deep` or `own` already applied
            // here would also apply to anything evaluated through it. Only the configuration is
            // carried over -- the context clones what it is given, and that merge skips `$ops`, so
            // passing the live instance is safe even though the type only admits a plain IConfig.
            return createAssertScope(createContext(value, undefined, undefined, [ value ], _context.opts as unknown as IConfig), handlerCreator);
        }

        return createAssertScope(_context.new(value), handlerCreator);
    }

    function newInst<V>(value?: V, overrides?: IScopeContextOverrides): any {
        if (arguments.length === 0) {
            // No value provided so use the current value
            value = _context.value;
        }

        updateCtx(value, overrides);
        return creators.v.newAssertInst(theScope);
    }

    /**
     * Creates a new empty instance that can be extended or decorated with instance functions for usage
     * via operations.
     */
    function newEmptyInst<V>(value?: V): any {
        if (arguments.length === 0) {
            // No value provided so use the current value
            value = _context.value;
        }

        updateCtx(value);
        return creators.v.newEmptyAssertInst(theScope);
    }

    /**
     * Updates the current context with the given value and optional overrides, this is
     * used to update the current context with the new value and overrides.
     * It avoids the need to create a new {@link IAssertScope} instance for each operation
     * and allows the scope to be updated in place, so all functions of the current instance
     * can be chained together.
     * @param value - The value to update the context with.
     * @param overrides - The optional overrides for the context
     * @returns The current scope
     */
    function updateCtx<T>(value: T, overrides?: IScopeContextOverrides): IAssertScope {
        if (value !== _context.value || overrides) {
            _context = _context.new(value, overrides);
            // Update the context property value directly to avoid the overhead of redefining
            // the property and to preserve the readonly nature of the property for external callers.
            objDefine(theScope, "context", {
                v: _context,
                w: false
            });
        }

        return theScope;
    }

    /**
     * Executes the given function within the scope `this` of the current {@link IAssertScope}
     * passing the provided arguments, the result of the function will be returned.
     * @param fn - The function to execute.
     * @param args - The arguments to pass to the function.
     * @returns The result of the function.
     */
    function _exec<F extends IScopeFn, R = ReturnType<F>>(fn: F, args: Parameters<F>, funcName?: string): R {
        let theFuncName = funcName || fn.name || (fn as any)["displayName"] || "anonymous";
        if (_context.opts.isVerbose) {
            theScope.context.setOp("[[ex:" + theFuncName + "]]");
        }

        _context.set(EXEC, theFuncName);
        _context._$stackFn.push(_exec);

        return useScope(_context, () => {
            return fn.apply(theScope, args);
        });
    }

    function fail(failMsg: MsgSource, details?: any): never;
    function fail(_actual: any, _expected: any, _failMsg?: MsgSource, _operator?: string): never {
        _failFn(theScope, arrSlice(arguments));
    }

    function fatal(evalMsg: MsgSource, details?: any):never {
        _fatalFn(theScope, evalMsg, details);
    }

    function createOperation<T>(funcs: AssertScopeFuncDefs<T>, obj?: any): T {
        if (!obj) {
            if (_useSharedProto) {
                // Fast path: the operation getters are created once, on a prototype shared by every
                // instance for this `funcs` table, and each instance is given them as its own properties.
                return _createOpInst(_getOpProto(funcs, createOperation), theScope);
            }

            obj = newEmptyInst();
        } else {
            // Make sure that the obj is tagged with the current scope so that
            // the scope can be used for any chained operations.
            _setAssertScope(obj, theScope);
        }

        _addAssertInstFuncs(obj, funcs, true, createOperation);

        return obj;
    }

    theScope.that = creators.v.newAssertInst(theScope);

    return theScope;
}
