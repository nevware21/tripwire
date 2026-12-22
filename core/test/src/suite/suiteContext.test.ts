/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { createPromise, IPromise } from "@nevware21/ts-async";
import { assert } from "../../../src/assert/assertClass";
import { assertConfig } from "../../../src/config/assertConfig";
import { useHost } from "../../../src/config/configHost";
import { _gblConfigHost } from "../../../src/internal/_configHost";
import { ISuiteContext } from "../../../src/interfaces/suite/ISuiteContext";
import { it as selfIt } from "../../../src/suite/it";
import { _getCurrentSuite, createSuite, describe as selfDescribe, fdescribe, getRootSuite, resetSuite, useSuite, xdescribe } from "../../../src/suite/suite";

/**
 * The context a suite definition runs with (`this` inside describe/useSuite): the timeout, slow and retries
 * settings it reads come from the suite itself, then its ancestors, then the active configuration.
 */
describe("suite definition context", () => {
    it("should fall back to the configuration defaults when nothing is set", () => {
        const root = createSuite();
        let seen: { timeout: number; slow: number; retries: number } = null;

        useSuite(root, function (this: ISuiteContext) {
            seen = { timeout: this.timeout(), slow: this.slow(), retries: this.retries() };
        });

        assert.equal(seen.timeout, assertConfig.timeout);
        assert.equal(seen.slow, assertConfig.slow);
        assert.equal(seen.retries, assertConfig.retries);
    });

    it("should read the values set on the suite and return the context when setting", () => {
        const root = createSuite();
        let chained: any[] = [];

        useSuite(root, function (this: ISuiteContext) {
            chained.push(this.timeout(500));
            chained.push(this.slow(20));
            chained.push(this.retries(3));

            assert.equal(this.timeout(), 500);
            assert.equal(this.slow(), 20);
            assert.equal(this.retries(), 3);
        });

        assert.equal(root.timeout, 500);
        assert.equal(root.slow, 20);
        assert.equal(root.retries, 3);
        chained.forEach((value) => {
            assert.isObject(value, "setting returns the context for chaining");
        });
    });

    it("should inherit the values of an ancestor suite", () => {
        const root = createSuite();
        let inner: { timeout: number; slow: number; retries: number } = null;
        let innerSuite: any = null;

        useSuite(root, function (this: ISuiteContext) {
            this.timeout(750);
            this.retries(2);

            selfDescribe("outer", function () {
                selfDescribe("inner", function (this: ISuiteContext) {
                    inner = { timeout: this.timeout(), slow: this.slow(), retries: this.retries() };
                    selfIt("test", () => {});
                });
            });
        });

        innerSuite = root.suites[0].suites[0];
        assert.equal(inner.timeout, 750, "the timeout comes from the root");
        assert.equal(inner.retries, 2, "the retries come from the root");
        assert.equal(inner.slow, assertConfig.slow, "nothing set the slow threshold, so the default applies");
        assert.equal(innerSuite.tests[0].timeout, 750, "tests inherit the suite's effective timeout");
    });

    it("should expose the server of the active host", () => {
        const root = createSuite();
        let server: any = "unset";

        // Under the tripwire runner the active host is the runner's own, which does provide a server, so the
        // global default host is installed explicitly: it has no provider and therefore no server.
        useHost(_gblConfigHost(), () => {
            useSuite(root, function (this: ISuiteContext) {
                server = this.server;
            });
        });

        assert.isNull(server, "no provider is configured, so there is no server");
    });

    it("should restore the previous context when the definition throws", () => {
        const first = createSuite();
        const second = createSuite();

        assert.throws(() => {
            useSuite(first, () => {
                selfDescribe("before the failure", () => {});
                throw new Error("definition failed");
            });
        }, "definition failed");

        assert.equal(first.suites.length, 1, "what was defined before the throw is kept");

        useSuite(second, () => {
            selfDescribe("after the failure", () => {
                selfIt("still registers against the right suite", () => {});
            });
        });

        assert.equal(second.suites.length, 1);
        assert.equal(second.suites[0].description, "after the failure");
        assert.equal(first.suites.length, 1, "the failed definition's suite is untouched");
    });

    it("should close an asynchronous describe as its callback returns, as Mocha does", async () => {
        resetSuite();
        let resolveOuter: () => void;
        let outerPromise: IPromise<void>;

        try {
            const returned = selfDescribe("outer", () => {
                // One that never settles
                selfDescribe("inner", () => createPromise<void>(() => {}));
                selfIt("declared before it returns", () => {});

                outerPromise = createPromise<void>((resolve) => {
                    resolveOuter = resolve;
                });

                return outerPromise;
            });

            assert.isUndefined(returned, "there is nothing to wait for");
            const outer = getRootSuite().suites[0];
            assert.equal(outer.suites[0].description, "inner");
            assert.equal(outer.tests.length, 1, "what the callback declared before it returned is the suite's");
            assert.equal(_getCurrentSuite(), getRootSuite(), "both are closed, though neither promise has settled");

            selfDescribe("sibling", () => {});
            assert.equal(getRootSuite().suites.length, 2, "a later describe is a sibling of the outer suite, not nested in it");

            resolveOuter();
            await outerPromise;
            assert.equal(_getCurrentSuite(), getRootSuite(), "its promise settling changes nothing");
        } finally {
            resetSuite();
        }
    });

    it("should not hold a suite open for the promise its callback returns", async () => {
        const root = createSuite();
        let resolveLate: () => void;
        let late: IPromise<void>;

        useSuite(root, () => {
            selfDescribe("async parent", () => {
                selfIt("declared before its promise", () => {});
                late = createPromise<void>((resolve) => {
                    resolveLate = resolve;
                });

                return late;
            });

            selfDescribe("sibling", () => {});
        });

        assert.equal(root.suites.length, 2, "the next describe is a sibling, not nested in the pending one");
        assert.equal(root.suites[0].tests.length, 1, "what was declared before it returned belongs to the suite");
        assert.equal(root.suites[0].suites.length, 0);
        assert.equal(root.suites[1].description, "sibling");

        resolveLate();
        await late;
    });

    it("should close the only and skip variants, xdescribe and fdescribe as describe does", () => {
        const root = createSuite();
        const variants = [
            { name: "describe.only", define: selfDescribe.only, only: true },
            { name: "describe.skip", define: selfDescribe.skip, skip: true },
            { name: "fdescribe", define: fdescribe, only: true },
            { name: "xdescribe", define: xdescribe, skip: true }
        ];

        useSuite(root, () => {
            variants.forEach((variant) => {
                const returned = variant.define(variant.name, () => {
                    selfIt("declared before it returns", () => {});

                    return createPromise<void>(() => {});
                });

                assert.isUndefined(returned, variant.name + " has nothing to wait for");
                selfDescribe("after " + variant.name, () => {});
            });
        });

        assert.deepEqual(root.suites.map((suite) => suite.description), [
            "describe.only", "after describe.only", "describe.skip", "after describe.skip",
            "fdescribe", "after fdescribe", "xdescribe", "after xdescribe"
        ], "each closed as its callback returned: the next describe is a sibling");
        variants.forEach((variant, idx) => {
            const suite = root.suites[idx * 2];
            assert.equal(suite.tests.length, 1, variant.name);
            assert.equal(!!suite.only, !!variant.only, variant.name + " only");
            assert.equal(!!suite.skip, !!variant.skip, variant.name + " skip");
        });
    });
});
