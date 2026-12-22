/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { isString } from "@nevware21/ts-utils";
import { assert } from "../../../src/assert/assertClass";
import { AssertionError } from "../../../src/assert/assertionError";
import { AbortError } from "../../../src/errors/abortError";
import { SkipError } from "../../../src/errors/skipError";
import { TimeoutError } from "../../../src/errors/timeoutError";
import { TripwireError } from "../../../src/errors/tripwireError";

/**
 * The three errors the runner uses to steer a run: a skip, an abort and an exceeded timeout. Each is a
 * TripwireError with its own name and JSON shape.
 */
describe("runner errors", () => {
    describe("SkipError", () => {
        it("should be a TripwireError with its own name", () => {
            const error = new SkipError("Test skipped");

            assert.equal(error.name, "SkipError");
            assert.equal(error.message, "Test skipped");
            assert.ok(error instanceof SkipError);
            assert.ok(error instanceof TripwireError);
            assert.ok(error instanceof Error);
            assert.isTrue(isString(error.stack));
        });

        it("should carry props and an inner exception", () => {
            const inner = new Error("because");
            const error = new SkipError("skipped", { reason: "flaky" } as any, inner);

            assert.deepEqual(error.props, { reason: "flaky" });
            assert.equal((error as any).innerException, inner);
            assert.includes(error.message, "Caused by: because");
        });

        it("should serialise with toJSON", () => {
            const error: any = new SkipError("serialise me");

            const plain = error.toJSON();
            assert.equal(plain.name, "SkipError");
            assert.equal(plain.message, "serialise me");
            assert.isUndefined(plain.stack);

            assert.isTrue(isString(error.toJSON(true).stack));
        });

        it("should be catchable by type", () => {
            let caught: any = null;
            try {
                throw new SkipError("thrown");
            } catch (e) {
                caught = e;
            }

            assert.ok(caught instanceof SkipError);
            assert.isFalse(caught instanceof AbortError);
        });
    });

    describe("AbortError", () => {
        it("should be a TripwireError with its own name", () => {
            const error = new AbortError("Run aborted");

            assert.equal(error.name, "AbortError");
            assert.equal(error.message, "Run aborted");
            assert.ok(error instanceof AbortError);
            assert.ok(error instanceof TripwireError);
            assert.isTrue(isString(error.stack));
        });

        it("should carry props and an inner exception", () => {
            const inner = new Error("listener said so");
            const error = new AbortError("aborted", { source: "listener" } as any, inner);

            assert.deepEqual(error.props, { source: "listener" });
            assert.equal((error as any).innerException, inner);
            assert.includes(error.message, "Caused by: listener said so");
        });

        it("should serialise with toJSON", () => {
            const error: any = new AbortError("serialise me", {});

            const plain = error.toJSON();
            assert.equal(plain.name, "AbortError");
            assert.equal(plain.message, "serialise me");
            assert.isUndefined(plain.stack);

            assert.isTrue(isString(error.toJSON(true).stack));
        });
    });

    describe("TimeoutError", () => {
        it("should expose the timeout it reports", () => {
            const error = new TimeoutError("Timeout of 50ms exceeded", { timeoutMs: 50 });

            assert.equal(error.name, "TimeoutError");
            assert.equal(error.message, "Timeout of 50ms exceeded");
            assert.equal(error.timeoutMs, 50);
            assert.deepEqual(error.props, { timeoutMs: 50 });
            assert.ok(error instanceof TimeoutError);
            assert.ok(error instanceof TripwireError);
            assert.isTrue(isString(error.stack));
        });

        it("should keep the original timeout when a framework replaces it", () => {
            const error: any = new TimeoutError("Timeout", { timeoutMs: 50 });

            error.timeoutMs = 500;
            assert.equal(error.timeoutMs, 500);
            assert.equal(error.orgValues.timeoutMs, 50);
        });

        it("should carry an inner exception", () => {
            const inner = new Error("slow network");
            const error = new TimeoutError("Timeout", { timeoutMs: 10 }, inner);

            assert.equal((error as any).innerException, inner);
            assert.includes(error.message, "Caused by: slow network");
        });

        it("should serialise with toJSON including the timeout", () => {
            const error: any = new TimeoutError("serialise me", { timeoutMs: 75 });

            const plain = error.toJSON();
            assert.equal(plain.name, "TimeoutError");
            assert.equal(plain.message, "serialise me");
            assert.equal(plain.timeoutMs, 75);
            assert.isUndefined(plain.stack);

            assert.isTrue(isString(error.toJSON(true).stack));
        });
    });

    describe("given a message that looks like a stack", () => {
        const wording = "The page said:\n    at first\nthen: it stopped\n    at home";

        it("should keep all of it", () => {
            const error = new TripwireError(wording);

            assert.equal(error.message, wording);
            assert.equal(String(error), "TripwireError: " + wording);
        });

        it("should keep all of it in an error made from it", () => {
            const inner = new TripwireError(wording);
            const error: any = new TripwireError("Failed", undefined, inner);

            assert.equal(error.innerException, inner);
            assert.includes(error.message, "Failed");
            assert.includes(error.message, "then: it stopped");
        });

        it("should keep one that starts as a frame does", () => {
            assert.equal(new TimeoutError("at noon it timed out").message, "at noon it timed out");
        });
    });

    describe("examined by an assertion", () => {
        // Each is built inside the function the assertion calls, while its scope is active: the message is settled
        // as the error is built, so only there could the scope's props be added to it
        it("should keep their own message, which describes no assertion's props", async () => {
            let timeout: TimeoutError;
            assert.throws(() => {
                timeout = new TimeoutError("Timed out", { timeoutMs: 5 });
                throw timeout;
            }, TimeoutError);
            assert.equal(timeout.message, "Timed out", "built inside throws(), whose props are no TimeoutError's to describe");

            let abort: AbortError;
            await assert.rejects(async () => {
                abort = new AbortError("Aborted", { reason: "user" } as any);
                throw abort;
            }, AbortError);
            assert.equal(abort.message, "Aborted", "nor inside rejects()");

            let rejected: AbortError;
            await assert.rejects(() => {
                rejected = new AbortError("Rejected", { reason: "user" } as any);
                return Promise.reject(rejected);
            }, AbortError);
            assert.equal(rejected.message, "Rejected", "nor for a promise rejected with it");

            let skip: SkipError;
            assert.throws(() => {
                skip = new SkipError("Skipped", { reason: "flaky" } as any);
                throw skip;
            }, "Skipped");
            assert.equal(skip.message, "Skipped", "nor for a check of the message itself");
        });

        it("should describe an AssertionError's props when it is built inside an assertion, as in 0.1.8", () => {
            let inner: AssertionError<any>;
            assert.throws(() => {
                inner = new AssertionError("Mine", { expected: 1 } as any);
                throw inner;
            }, AssertionError);
            assert.equal(inner.message.indexOf("Mine ::: "), 0, "its props follow its wording: " + inner.message);
        });
    });
});
