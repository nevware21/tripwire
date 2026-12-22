/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as tripwire from "@nevware21/tripwire";
import { assert } from "@nevware21/tripwire";
import { objGetPrototypeOf, objHasOwnProperty } from "@nevware21/ts-utils";
import {
    applyGlobalRunnerConfig, buildSuite, createRequire, getBrowserLoaderContext, ILoaderContext, installDefineRegistry, installProcessShim, setTripwireGlobals
} from "../../../src/shared/moduleLoader";

/**
 * The module loader is what the browser page and the worker use to run the bundled test modules: a
 * define registry the bundle fills, a require that instantiates factories on demand, and the helpers
 * that turn the loaded entries into a suite tree.
 */
describe("shared module loader", () => {
    const ctx: ILoaderContext = {
        global: { kind: "global" },
        globalThis: { kind: "globalThis" },
        window: { kind: "window" },
        self: { kind: "self" }
    };

    describe("installDefineRegistry", () => {
        it("installs the registry and the define function once", () => {
            const scope: any = {};

            const registry = installDefineRegistry(scope);
            assert.equal(registry, scope.__tripwireModules__);
            assert.isFunction(scope.__tripwireDefine__);

            const define = scope.__tripwireDefine__;
            assert.equal(installDefineRegistry(scope), registry, "a second install reuses the registry");
            assert.equal(scope.__tripwireDefine__, define, "and the define function");

            const factory: any = () => {};
            scope.__tripwireDefine__("a", factory, { "./b": "/src/b.js" });
            assert.equal(registry["a"], factory);
            assert.deepEqual(factory.requires, { "./b": "/src/b.js" }, "with what the modules it requires are registered as");
        });

        it("keeps a module whose id is __proto__ as an entry, in a registry with no prototype", () => {
            const scope: any = {};
            const registry = installDefineRegistry(scope);
            const factory = () => {};

            assert.isNull(objGetPrototypeOf(registry), "the registry has no prototype");
            scope.__tripwireDefine__("__proto__", factory);

            assert.isTrue(objHasOwnProperty(registry, "__proto__"), "an entry, rather than the registry's prototype");
            assert.equal(registry["__proto__"], factory);
            assert.isNull(objGetPrototypeOf(registry), "and it still has none");
        });
    });

    describe("createRequire", () => {
        it("instantiates a factory once and hands it the loader context", () => {
            let calls = 0;
            let received: any[] = [];
            const factories: Record<string, Function> = {
                "lib/a.js": function (...args: any[]) {
                    calls++;
                    received = args;
                    args[1].exports = { answer: 42 };
                }
            };

            const req = createRequire(factories, ctx);
            const first = req("lib/a.js");
            const second = req("lib/a.js");

            assert.deepEqual(first, { answer: 42 });
            assert.equal(first, second, "the module is cached");
            assert.equal(calls, 1);

            // (require, module, exports, global, globalThis, window, self, id, dirname)
            assert.isFunction(received[0]);
            assert.equal(received[1].id, "lib/a.js");
            assert.equal(received[3], ctx.global);
            assert.equal(received[4], ctx.globalThis);
            assert.equal(received[5], ctx.window);
            assert.equal(received[6], ctx.self);
            assert.equal(received[7], "lib/a.js");
            assert.equal(received[8], "lib", "the dirname is the id's folder");
        });

        it("resolves nested requires between factories and uses / for a root level id", () => {
            const factories: Record<string, Function> = {
                "b.js": function (require: any, module: any, exports: any, g: any, gt: any, w: any, s: any, id: string, dirname: string) {
                    exports.dirname = dirname;
                    exports.fromA = require("lib/a.js").value;
                },
                "lib/a.js": function (require: any, module: any) {
                    module.exports = { value: "A" };
                }
            };

            const result = createRequire(factories, ctx)("b.js");

            assert.equal(result.fromA, "A");
            assert.equal(result.dirname, "/");
        });

        it("resolves the names each module has the others by, which are its own", () => {
            const scope: any = {};
            const factories = installDefineRegistry(scope);
            scope.__tripwireDefine__("/test/a.js", (require: any, _module: any, exports: any) => {
                exports.near = require("./b").name;
                exports.far = require("../src/a").far;
                exports.byId = require("/test/b.js").name;
            }, { "./b": "/test/b.js", "../src/a": "/src/a.js" });
            scope.__tripwireDefine__("/src/a.js", (require: any, _module: any, exports: any) => {
                exports.far = require("./b").name;
            }, { "./b": "/src/b.js" });
            scope.__tripwireDefine__("/test/b.js", (_require: any, _module: any, exports: any) => {
                exports.name = "test/b";
            });
            scope.__tripwireDefine__("/src/b.js", (_require: any, _module: any, exports: any) => {
                exports.name = "src/b";
            });

            assert.deepEqual(createRequire(factories, ctx)("/test/a.js"), { near: "test/b", far: "src/b", byId: "test/b" });
        });

        it("has no module for a name that only an object's prototype has", () => {
            const factory: any = (require: any) => require("constructor");
            factory.requires = { "./b": "/src/b.js" };

            assert.throws(() => createRequire({ "/src/a.js": factory }, ctx)("/src/a.js"), "Cannot find module 'constructor' (required by /src/a.js)");
        });

        it("throws for an id that was never defined", () => {
            const req = createRequire({}, ctx);

            let error: any;
            try {
                req("missing.js");
            } catch (e) {
                error = e;
            }

            assert.includes(error.message, "Cannot find module 'missing.js': it is neither installed nor one of the tests' own");
            assert.equal(error.code, "MODULE_NOT_FOUND", "as Node marks it");
        });

        it("names the module that requires one that is not there, which can do without it", () => {
            const req = createRequire({
                "needs.js": (require: any) => {
                    require("fs");
                },
                "asks.js": (require: any, module: any) => {
                    try {
                        require("fs");
                    } catch (e: any) {
                        module.exports = "no " + e.code;
                    }
                }
            }, ctx);

            assert.throws(() => req("needs.js"), "Cannot find module 'fs' (required by needs.js): ");
            assert.equal(req("asks.js"), "no MODULE_NOT_FOUND");
        });

        it("gives the error of a module that failed to each that requires it, rather than the part of it that ran", () => {
            let runs = 0;
            const req = createRequire({
                "fails.js": (_require: any, _module: any, exports: any) => {
                    runs++;
                    exports.half = true;
                    throw new Error("failed as it loaded");
                }
            }, ctx);

            assert.throws(() => req("fails.js"), "failed as it loaded");
            assert.throws(() => req("fails.js"), "failed as it loaded");
            assert.equal(runs, 2);
        });

        it("gives two modules that require each other what each had by then", () => {
            const req = createRequire({
                "a.js": (require: any, _module: any, exports: any) => {
                    exports.early = 1;
                    exports.seen = require("b.js").seen;
                },
                "b.js": (require: any, _module: any, exports: any) => {
                    exports.seen = require("a.js").early;
                }
            }, ctx);

            assert.equal(req("a.js").seen, 1);
        });

        it("loads and caches a module whose id is __proto__, as it does any other", () => {
            const scope: any = {};
            let runs = 0;
            installDefineRegistry(scope);
            scope.__tripwireDefine__("__proto__", (_require: any, module: any) => {
                runs++;
                module.exports = { loaded: true };
            });

            const req = createRequire(scope.__tripwireModules__, ctx);
            const first = req("__proto__");

            assert.deepEqual(first, { loaded: true });
            assert.equal(req("__proto__"), first, "the module is cached");
            assert.equal(runs, 1, "rather than run again, as it would were the cache's prototype replaced");
        });

        it("rejects inherited ids and non-function factories with a TripwireError", () => {
            let inheritedError: any;
            try {
                createRequire({}, ctx)("constructor");
            } catch (e) {
                inheritedError = e;
            }

            assert.isInstanceOf(inheritedError, tripwire.TripwireError);
            assert.includes(inheritedError.message, "Cannot find module 'constructor'");

            let invalidFactoryError: any;
            try {
                createRequire({ "invalid.js": 42 } as any, ctx)("invalid.js");
            } catch (e) {
                invalidFactoryError = e;
            }

            assert.isInstanceOf(invalidFactoryError, tripwire.TripwireError);
            assert.equal(invalidFactoryError.message, "Invalid module factory in registry: invalid.js");
        });

        it("supplies a process that behaves like a colour capable terminal", async () => {
            const scope: any = {};
            createRequire({}, { global: scope, globalThis: scope, window: scope, self: scope });
            const shim = scope.process;

            assert.equal(shim.env.FORCE_COLOR, "1");
            assert.equal(shim.platform, "linux");
            assert.equal(shim.cwd(), "/");
            assert.deepEqual(shim.argv, []);

            let ticked = false;
            shim.nextTick(() => {
                ticked = true;
            });
            assert.isFalse(ticked, "nextTick is asynchronous");
            await Promise.resolve();
            await Promise.resolve();
            assert.isTrue(ticked);
        });

        it("makes process a global that a test can replace, put back and delete", () => {
            const scope: any = {};
            installProcessShim(scope);

            const shim = scope.process;
            assert.deepEqual(Object.keys(scope), [], "it is no more listed than any other global");

            scope.process = { platform: "win32" };
            assert.equal(scope.process.platform, "win32");
            scope.process = shim;
            assert.equal(scope.process, shim);
            assert.isTrue(delete scope.process);
            assert.isUndefined(scope.process);
        });

        it("leaves a process that is already there alone", () => {
            const own = { platform: "own" };
            const scope: any = { process: own };

            installProcessShim(scope);
            installProcessShim(null);

            assert.equal(scope.process, own);
        });
    });

    describe("loader contexts", () => {
        it("describes the browser globals", () => {
            const browser = getBrowserLoaderContext();

            assert.equal(browser.global, globalThis);
            assert.equal(browser.globalThis, globalThis);
            assert.equal(browser.window, (globalThis as any).window);
            assert.equal(browser.self, (globalThis as any).self);
        });
    });

    describe("setTripwireGlobals", () => {
        it("copies every suite, test, hook and assertion name onto the target", () => {
            const target: any = {};

            setTripwireGlobals(tripwire, target);

            ["describe", "suite", "xdescribe", "fdescribe", "it", "spec", "test", "xit", "fit",
                "before", "beforeAll", "beforeEach", "after", "afterAll", "afterEach", "assert", "expect"].forEach((name) => {
                assert.equal(target[name], (tripwire as any)[name], name);
            });
        });
    });

    describe("applyGlobalRunnerConfig", () => {
        it("applies the run's timeout, slow and retries settings, and puts the old values back", () => {
            const config: any = { timeout: 2000, slow: 75, retries: 0, other: "kept" };
            const restore = applyGlobalRunnerConfig({ assertConfig: config }, { timeout: 100, retries: 2, unrelated: true });

            assert.deepEqual(config, { timeout: 100, slow: 75, retries: 2, other: "kept" });

            restore();
            assert.deepEqual(config, { timeout: 2000, slow: 75, retries: 0, other: "kept" });
        });

        it("does nothing without a configuration or settings", () => {
            applyGlobalRunnerConfig(null, { timeout: 1 })();
            applyGlobalRunnerConfig({}, { timeout: 1 })();

            const config: any = { timeout: 3 };
            applyGlobalRunnerConfig({ assertConfig: config }, null)();
            assert.equal(config.timeout, 3);
        });
    });

    describe("buildSuite", () => {
        it("loads the entry modules into a fresh suite", async () => {
            const factories: Record<string, Function> = {
                "test/one.test.js": function () {
                    tripwire.describe("one", () => {
                        tripwire.it("passes", () => {});
                    });
                },
                "test/two.test.js": function () {
                    tripwire.describe("two", () => {
                        tripwire.it("also passes", () => {});
                    });
                }
            };
            const req = createRequire(factories, ctx);

            const suite = await buildSuite(tripwire, req, { entryIds: ["test/one.test.js", "test/two.test.js"] });

            assert.equal(suite.suites.length, 2);
            assert.equal(suite.suites[0].description, "one");
            assert.equal(suite.suites[1].description, "two");
            assert.equal(suite.suites[1].tests[0].description, "also passes");
        });

        it("closes an async describe as its callback returns, and keeps what it declares after an await in the suite's root, as Mocha does", async () => {
            const factories: Record<string, Function> = {
                "test/async.test.js": function () {
                    tripwire.describe("async", async () => {
                        tripwire.it("before the await", () => {});
                        await Promise.resolve();
                        tripwire.it("after the await", () => {});
                    });
                    tripwire.describe("next", () => {
                        tripwire.it("is not nested", () => {});
                    });
                }
            };

            const suite = await buildSuite(tripwire, createRequire(factories, ctx), { entryIds: ["test/async.test.js"] });

            assert.deepEqual(suite.suites.map((child: any) => child.description), ["async", "next"]);
            assert.deepEqual(suite.suites[0].tests.map((test: any) => test.description), ["before the await"]);
            assert.deepEqual(suite.tests.map((test: any) => test.description), ["after the await"], "built into this suite: the loading waits for it");
        });

        it("builds an empty suite for a payload without entries", async () => {
            const suite = await buildSuite(tripwire, createRequire({}, ctx), {});

            assert.equal(suite.suites.length, 0);
            assert.equal(suite.tests.length, 0);
        });
    });
});
