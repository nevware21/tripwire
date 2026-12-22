/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2024-2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import {
    arrForEach, dumpObj, getLazy, ILazyValue, newSymbol, objCreate, objDefine, objDefineProp, objGetOwnPropertyDescriptor,
    objHasOwnProperty, objKeys
} from "@nevware21/ts-utils";
import { IAssertInstHandlers } from "../interface/IAssertInstHandlers";
import { IAssertInstCore } from "../interface/IAssertInstCore";
import { IAssertScope } from "../interface/IAssertScope";
import { AssertionError } from "../assertionError";

/**
 * @internal
 * @ignore
 * The symbol used to tag assertion instances, using `newSymbol` to ensure uniqueness
 * across multiple instances of the library.
 */
const cAssertTag:symbol = newSymbol("@nevware21/tripwire#IAssertInst");

/**
 * @internal
 * @ignore
 * The symbol used to tag the scope instance for assertion instances, using `newSymbol`
 * to ensure uniqueness across multiple instances of the library.
 */
const cScopeTag:symbol = newSymbol("@nevware21/tripwire#IAssertScope");

/**
 * @internal
 * @ignore
 * The symbol a shared operation prototype keeps its own operations under, as the property descriptors
 * {@link _createOpInst} gives each instance, using `newSymbol` to ensure uniqueness across multiple
 * instances of the library.
 */
const cOpDescsTag:symbol = newSymbol("@nevware21/tripwire#opDescs");

/**
 * @internal
 * @ignore
 * Checks if the provided object is an instance of the {@link IAssertInst} interface.
 * @param obj - The object to check.
 * @returns - `true` if the object is an instance of the {@link IAssertInst} interface, otherwise `false`.
 */
export function _isAssertInst<T extends IAssertInstCore>(obj: any): obj is T {
    if (obj && obj[cAssertTag]) {
        return true;
    }

    return false;
}

/**
 * Returns the scope instance for the given instance.
 * @param inst - The instance to get the scope for.
 * @returns - The scope instance for the instance.
 */
export function _getAssertScope<T>(inst: T): IAssertScope {
    return (inst as any)[cScopeTag] as IAssertScope;
}

export function _setAssertScope<T>(inst: T, scope: IAssertScope, internalErrorStackStart?: Function): void {
    if (cScopeTag in (inst as any) && (inst as any)[cScopeTag] !== scope) {
        throw new AssertionError("Cannot reset the scope of an object that already has a scope", null, internalErrorStackStart);
    }

    objDefine(inst as any, cScopeTag, {
        v: scope,
        e: false
    });

    // Sanity check to ensure the scope was set, if the object was frozen this will likely fail
    if ((inst as any)[cScopeTag] !== scope) {
        throw new AssertionError("Unable to set the scope for an operation - " + dumpObj(inst), null, internalErrorStackStart);
    }
}

/**
 * @internal
 * @ignore
 * Internal function to create a lazy creator {@link IAssertInstHandlers} wrapper that will call
 * the provided creator functions and tag the new instances as assertion instances.
 * @param creator - The creator function to use to create the new instances.
 * @returns - A new lazy value that will create the new instances.
 */
/**
 * Tags the target (normally a shared operation prototype) as an assertion instance so that any object
 * created with it as its prototype is recognised by {@link _isAssertInst}.
 * @internal
 */
export function _tagAssertInst(target: any): void {
    objDefine(target, cAssertTag, {
        v: true,
        e: false
    });
}

/**
 * @internal
 * @ignore
 * The operations a shared operation prototype gives each instance created from it as its own: their names,
 * and the property descriptor of each at the same index.
 */
interface _IOpDescs {
    k: string[];
    d: PropertyDescriptor[];
}

/**
 * The operations a shared operation prototype defines itself, as the property descriptors each instance
 * created from it is given as its own, built the first time the prototype is used and kept on it. The
 * getters are the prototype's own, which resolve their scope from the instance they are read from, so
 * every instance shares them; none of Object's own names (`constructor`, `toString`, ...) is copied, and
 * nothing the prototype inherits (`fail`, `fatal`) is either.
 *
 * Each copy is configurable, as each instance's operations were when every instance defined its own
 * (0.1.8), so an operation an instance owns can still be replaced on that instance.
 * @internal
 */
function _getOpDescs(proto: any): _IOpDescs {
    let ops: _IOpDescs = objHasOwnProperty(proto, cOpDescsTag) ? proto[cOpDescsTag] : null;
    if (!ops) {
        ops = { k: [], d: [] };
        arrForEach(objKeys(proto), (key) => {
            if (!objHasOwnProperty(Object.prototype, key)) {
                let desc = objGetOwnPropertyDescriptor(proto, key);
                if (desc) {
                    // Only the fields the operation has: an engine defines a property given an explicit
                    // `set: undefined` at about twice the cost of one given only its getter
                    let opDesc: PropertyDescriptor = {
                        configurable: true,
                        enumerable: desc.enumerable
                    };
                    if (desc.get || desc.set) {
                        if (desc.get) {
                            opDesc.get = desc.get;
                        }
                        if (desc.set) {
                            opDesc.set = desc.set;
                        }
                    } else {
                        opDesc.value = desc.value;
                        opDesc.writable = desc.writable;
                    }

                    ops.k.push(key);
                    ops.d.push(opDesc);
                }
            }
        });

        objDefine(proto, cOpDescsTag, {
            v: ops,
            e: false
        });
    }

    return ops;
}

/**
 * Creates a new operation instance from a shared (already tagged and populated) prototype, binding it to
 * the provided scope. This is the fast path used by `createOperation`: the operation getters are created
 * once, on the prototype, and each instance is given them as its own properties, so that `Object.keys()`
 * and `hasOwnProperty()` see an instance's operations as they did when every instance created its own.
 *
 * They are defined one at a time, always in the same order: an engine then gives every instance from the
 * prototype the same shape, which costs about a third less than a single `Object.create(proto, descs)`.
 * @internal
 */
export function _createOpInst(proto: any, scope: IAssertScope): any {
    let inst = objCreate(proto);
    let ops = _getOpDescs(proto);
    let keys = ops.k;
    let descs = ops.d;
    for (let lp = 0; lp < keys.length; lp++) {
        objDefineProp(inst, keys[lp], descs[lp]);
    }

    objDefine(inst, cScopeTag, {
        v: scope,
        e: false
    });

    return inst;
}

export function _createLazyInstHandler(creator: () => IAssertInstHandlers): ILazyValue<IAssertInstHandlers> {
    return getLazy<IAssertInstHandlers>(() => {
        let theCreator = creator();

        function _creator(newFunc: keyof IAssertInstHandlers) {
            return (scope: IAssertScope) => {
                let newInst = theCreator[newFunc](scope);

                // Tags the instance as an assertion instance
                objDefine(newInst, cAssertTag, {
                    v: true,
                    e: false
                });

                objDefine(newInst, cScopeTag, {
                    v: scope,
                    e: false
                });

                return newInst;
            };
        }

        return {
            newAssertInst: _creator("newAssertInst"),
            newEmptyAssertInst: _creator("newEmptyAssertInst")
        };
    });
}
