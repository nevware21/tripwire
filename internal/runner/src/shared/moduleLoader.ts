/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

/**
 * Shared module-loading runtime for both the browser (main-thread, iframe) and worker
 * (Web Worker) test targets. Modules are served as real, individually-fetchable network
 * resources (real `<script>` tags / `importScripts()` URLs) rather than eval'd from an
 * inlined JSON payload -- each module's wrapped source (see `../execute/moduleAssets.ts`)
 * calls `__tripwireDefine__(id, factory, requires)` to register itself into a registry when its script
 * loads; `createRequire()` implements the same synchronous, cache-on-first-require CommonJS
 * semantics tests depend on, pulling factories from that registry instead of compiling source
 * text via `new Function(...)`.
 *
 * This lives under `src/shared/` rather than `src/ux/` precisely so the minimal worker bundle
 * can import it -- see `./suiteNames.ts` for the full reasoning.
 */

import { arrSlice, isFunction, isUndefined, objCreate, objDefineProp, objHasOwnProperty } from "@nevware21/ts-utils";
import { TripwireError } from "@nevware21/tripwire";
import { afterTimerTick } from "./timers";

export interface ILoaderContext {
    global: any;
    globalThis: any;
    window: any;
    self: any;
}

/**
 * Idempotently installs the `__tripwireDefine__` registry function onto `scope` (the
 * browser `window` or the worker `self`) and returns the underlying registry object.
 *
 * The registry has no prototype, nor has the one frame.html creates for the browser target before
 * this runs: an id is only ever an entry, so `__proto__` is stored rather than replacing the
 * registry's prototype, and no id names one of `Object.prototype`'s methods.
 *
 * A module is defined with what each module it requires is registered as, by the name it has it by, which
 * is kept on its factory.
 */
export function installDefineRegistry(scope: any): Record<string, Function> {
    scope.__tripwireModules__ = scope.__tripwireModules__ || objCreate(null);
    scope.__tripwireDefine__ = scope.__tripwireDefine__ || function(id: string, factory: any, requires?: Record<string, string>) {
        factory.requires = requires;
        scope.__tripwireModules__[id] = factory;
    };

    return scope.__tripwireModules__;
}

/**
 * Creates a synchronous `require(id)` function backed by a registry of already-loaded
 * `__tripwireDefine__`-registered factories, rather than compiling source text. Each module's own
 * `require` takes the names it has the others by, as well as what they are registered as.
 */
export function createRequire(factories: Record<string, Function>, ctx: ILoaderContext): (id: string) => any {
    // Without a prototype, as the registry is (see installDefineRegistry)
    const cache: { [id: string]: { id: string; exports: any } } = objCreate(null);

    installProcessShim(ctx.globalThis);

    function _load(id: string, requiredBy?: string): any {
        if (objHasOwnProperty(cache, id)) {
            return cache[id].exports;
        }

        if (!objHasOwnProperty(factories, id)) {
            const error: any = new TripwireError("Cannot find module '" + id + "'" + (requiredBy ? " (required by " + requiredBy + ")" : "") +
                ": it is neither installed nor one of the tests' own, or it is one of Node.js's, which browsers and workers do not have." +
                " Require it only where it exists, or run what needs it with --target node", { id: id });

            // As Node marks it, for the code that looks for a module it can do without
            error.code = "MODULE_NOT_FOUND";
            throw error;
        }

        const factory: any = factories[id];
        if (!isFunction(factory)) {
            throw new TripwireError("Invalid module factory in registry: " + id, { id: id });
        }

        const module = { id, exports: {} as any };
        let loaded = false;
        cache[id] = module;

        const dirPos = id.lastIndexOf("/");
        const dirname = dirPos !== -1 ? id.substring(0, dirPos) : "/";
        const requires = factory.requires || {};

        try {
            factory((dep: string) => _load(objHasOwnProperty(requires, dep) ? requires[dep] : dep, id), module, module.exports, ctx.global, ctx.globalThis, ctx.window, ctx.self, id, dirname);
            loaded = true;
        } finally {
            if (!loaded) {
                // As Node does: the next to require it gets its error, not the part of it that ran
                delete cache[id];
            }
        }

        return module.exports;
    }

    return (id: string) => _load(id);
}

/**
 * Gives the page or the worker a stand-in for Node's `process`, which much code written for both reads
 * without asking. It is a global, as it is in Node, that a test may replace or delete and that code under
 * test then sees, and is left out of a listing of the globals.
 * @param scope - The page's `window`, or the worker's `self`.
 */
export function installProcessShim(scope: any): void {
    if (scope && isUndefined(scope.process)) {
        objDefineProp(scope, "process", {
            value: {
                env: { FORCE_COLOR: "1", TERM: "xterm-256color" },
                argv: [],
                versions: {},
                platform: "linux",
                cwd: function() {
                    return "/";
                },
                nextTick: function(cb: (...args: any[]) => void) {
                    const args = arrSlice(arguments, 1);
                    Promise.resolve().then(() => cb.apply(null, args));
                }
            },
            configurable: true,
            writable: true,
            enumerable: false
        });
    }
}

export function getBrowserLoaderContext(): ILoaderContext {
    return {
        global: globalThis,
        globalThis: globalThis,
        window: (globalThis as any).window,
        self: (globalThis as any).self
    };
}

export function getWorkerLoaderContext(): ILoaderContext {
    return {
        global: self,
        globalThis: self,
        window: undefined,
        self: self
    };
}

export function setTripwireGlobals(tripwire: any, target: any): void {
    target.describe = tripwire.describe;
    target.suite = tripwire.suite;
    target.xdescribe = tripwire.xdescribe;
    target.fdescribe = tripwire.fdescribe;
    target.it = tripwire.it;
    target.spec = tripwire.spec;
    target.test = tripwire.test;
    target.xit = tripwire.xit;
    target.fit = tripwire.fit;
    target.before = tripwire.before;
    target.beforeAll = tripwire.beforeAll;
    target.beforeEach = tripwire.beforeEach;
    target.after = tripwire.after;
    target.afterAll = tripwire.afterAll;
    target.afterEach = tripwire.afterEach;
    target.assert = tripwire.assert;
    target.expect = tripwire.expect;
}

/**
 * Makes the `--slow`/`--timeout`/`--retries` run settings that were supplied the defaults of tripwire's
 * own configuration, as the node target does: what every test and hook runs with, other than those whose
 * suite, or who themselves, set their own. To be called before the runner is created, which takes a copy.
 * @returns A function which puts the previous values back, for once the run is over.
 */
export function applyGlobalRunnerConfig(tripwire: any, settings: any): () => void {
    const assertConfig = tripwire ? tripwire.assertConfig : null;
    if (!assertConfig) {
        return () => { /* noop */ };
    }

    const trackedKeys = ["timeout", "slow", "retries"];
    const previous: any = {};
    const changed: string[] = [];

    for (let i = 0; i < trackedKeys.length; i++) {
        const key = trackedKeys[i];
        const value = settings ? (settings as any)[key] : undefined;
        if (value !== undefined) {
            previous[key] = assertConfig[key];
            assertConfig[key] = value;
            changed.push(key);
        }
    }

    return () => {
        for (let i = 0; i < changed.length; i++) {
            assertConfig[changed[i]] = previous[changed[i]];
        }
    };
}

export async function buildSuite(tripwire: any, req: (id: string) => any, payloadObj: any): Promise<any> {
    tripwire.resetSuite();
    const suite = tripwire.createSuite();

    await Promise.resolve(tripwire.useSuite(suite, function() {
        const entryIds: string[] = payloadObj.entryIds || [];
        for (let i = 0; i < entryIds.length; i++) {
            req(entryIds[i]);
        }

        // An async describe is closed as its callback returns, as in Mocha: what it declares after an
        // `await` goes to this suite's root, as it does there, while this is still the suite declared into
        return afterTimerTick();
    }));

    return suite;
}
