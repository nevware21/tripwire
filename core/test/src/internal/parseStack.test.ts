/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2024 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { dumpObj } from "@nevware21/ts-utils";
import { assert } from "../../../src/assert/assertClass";
import { parseStack } from "../../../src/internal/parseStack";
import { expect } from "../../../src/assert/expect";

describe("stackParser", function () {
    it("should parse stack", function () {
        const stack = new Error().stack;
        const parsed = parseStack(stack);

        assert.strictEqual(parsed.stack, stack);
        assert.isNotNull(parsed);
        assert.isNotNull(parsed.message);
        assert.isNotNull(parsed.trailMessage);
        assert.isArray(parsed.lines);
    });

    it("should parse stack from string", function () {
        const sampleStack = "expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at assert (./core/src/assert/assertClass.ts:120:19)\n" +
        "    at ./core/test/src/assert/assert.test.ts:52:23\n" +
        "    at checkError (./core/test/src/support/checkError.ts:57:9)\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at callFn (./common/temp/node_modules/mocha/lib/runnable.js:364:21)\n" +
        "    at Test.Runnable.run (./common/temp/node_modules/mocha/lib/runnable.js:352:5)\n" +
        "    at Runner.runTest (./common/temp/node_modules/mocha/lib/runner.js:677:10)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:800:12\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:592:14)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:602:7\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:485:14)\n" +
        "    at Immediate._onImmediate (./common/temp/node_modules/mocha/lib/runner.js:570:5)\n" +
        "    at processImmediate (node:internal/timers:478:21)\n";
        const parsed = parseStack(sampleStack);

        assert.strictEqual(parsed.stack, sampleStack);
        assert.isNotNull(parsed);
        assert.isNotNull(parsed.message);
        assert.isNotNull(parsed.trailMessage);
        assert.isArray(parsed.lines);

        assert.equal(parsed.lines.length, 14, dumpObj(parsed.lines));
        assert.equal(parsed.message, "expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`");
        assert.equal(parsed.lines[0], "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)");
        assert.equal(parsed.lines[1], "    at assert (./core/src/assert/assertClass.ts:120:19)");
    });

    it("should parse stack from string with an at contained in the messate", function () {
        const sampleStack = "expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend` at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at assert (./core/src/assert/assertClass.ts:120:19)\n" +
        "    at ./core/test/src/assert/assert.test.ts:52:23\n" +
        "    at checkError (./core/test/src/support/checkError.ts:57:9)\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at callFn (./common/temp/node_modules/mocha/lib/runnable.js:364:21)\n" +
        "    at Test.Runnable.run (./common/temp/node_modules/mocha/lib/runnable.js:352:5)\n" +
        "    at Runner.runTest (./common/temp/node_modules/mocha/lib/runner.js:677:10)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:800:12\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:592:14)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:602:7\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:485:14)\n" +
        "    at Immediate._onImmediate (./common/temp/node_modules/mocha/lib/runner.js:570:5)\n" +
        "    at processImmediate (node:internal/timers:478:21)\n";
        const parsed = parseStack(sampleStack);

        assert.strictEqual(parsed.stack, sampleStack);
        assert.isNotNull(parsed);
        assert.isNotNull(parsed.message);
        assert.isNotNull(parsed.trailMessage);
        assert.isArray(parsed.lines);

        assert.equal(parsed.lines.length, 13, dumpObj(parsed.lines));
        assert.equal(parsed.message, "expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend` at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)");
        assert.equal(parsed.lines[0], "    at assert (./core/src/assert/assertClass.ts:120:19)");
    });

    it("should parse stack with limited lines", function () {
        const sampleStack = "expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at assert (./core/src/assert/assertClass.ts:120:19)\n" +
        "    at ./core/test/src/assert/assert.test.ts:52:23\n" +
        "    at checkError (./core/test/src/support/checkError.ts:57:9)\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at callFn (./common/temp/node_modules/mocha/lib/runnable.js:364:21)\n" +
        "    at Test.Runnable.run (./common/temp/node_modules/mocha/lib/runnable.js:352:5)\n" +
        "    at Runner.runTest (./common/temp/node_modules/mocha/lib/runner.js:677:10)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:800:12\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:592:14)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:602:7\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:485:14)\n" +
        "    at Immediate._onImmediate (./common/temp/node_modules/mocha/lib/runner.js:570:5)\n" +
        "    at processImmediate (node:internal/timers:478:21)\n";
        const parsed = parseStack(sampleStack);

        assert.strictEqual(parsed.stack, sampleStack);
        assert.isNotNull(parsed);
        assert.isNotNull(parsed.message);
        assert.isNotNull(parsed.trailMessage);
        assert.isArray(parsed.lines);

        assert.equal(parsed.lines.length, 14, dumpObj(parsed.lines));
        assert.equal(parsed.message, "expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`");
        assert.equal(parsed.lines[0], "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)");
        assert.equal(parsed.lines[1], "    at assert (./core/src/assert/assertClass.ts:120:19)");
        expect(parsed.formatStack(5)).equals("expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`\n" +
            "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
            "    at assert (./core/src/assert/assertClass.ts:120:19)\n" +
            "    at ./core/test/src/assert/assert.test.ts:52:23\n" +
            "    at checkError (./core/test/src/support/checkError.ts:57:9)\n" +
            "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)");
    });

    it("should parse stack with a multiple lines in the message", function () {
        const sampleStack = "expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`\n" +
        "    actual: darkness\n" +
        "    expected: friend\n" +
        "\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at assert (./core/src/assert/assertClass.ts:120:19)\n" +
        "    at ./core/test/src/assert/assert.test.ts:52:23\n" +
        "    at checkError (./core/test/src/support/checkError.ts:57:9)\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at callFn (./common/temp/node_modules/mocha/lib/runnable.js:364:21)\n" +
        "    at Test.Runnable.run (./common/temp/node_modules/mocha/lib/runnable.js:352:5)\n" +
        "    at Runner.runTest (./common/temp/node_modules/mocha/lib/runner.js:677:10)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:800:12\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:592:14)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:602:7\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:485:14)\n" +
        "    at Immediate._onImmediate (./common/temp/node_modules/mocha/lib/runner.js:570:5)\n" +
        "    at processImmediate (node:internal/timers:478:21)\n";
        const parsed = parseStack(sampleStack);

        assert.strictEqual(parsed.stack, sampleStack);
        assert.isNotNull(parsed);
        assert.isNotNull(parsed.message);
        assert.isNotNull(parsed.trailMessage);
        assert.isArray(parsed.lines);

        assert.equal(parsed.lines.length, 14, dumpObj(parsed.lines));
        assert.equal(parsed.message, "expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`\n" +
            "    actual: darkness\n" +
            "    expected: friend\n");
        assert.equal(parsed.lines[0], "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)");
        assert.equal(parsed.lines[1], "    at assert (./core/src/assert/assertClass.ts:120:19)");
    });

    it("formatting a parsed stack should result in the original stack", function () {
        const stack = new Error().stack;
        const parsed = parseStack(stack);

        assert.strictEqual(parsed.stack, stack);
        assert.isNotNull(parsed);
        assert.isNotNull(parsed.message);
        assert.isNotNull(parsed.trailMessage);
        assert.isArray(parsed.lines);

        const formatted = parsed.formatStack();
        assert.equal(formatted, stack);
    });

    it("formatting a parsed stack with a limit should result in the original stack with the limit", function () {
        const stack = new Error().stack;
        const parsed = parseStack(stack);

        assert.strictEqual(parsed.stack, stack);
        assert.isNotNull(parsed);
        assert.isNotNull(parsed.message);
        assert.isNotNull(parsed.trailMessage);
        assert.isArray(parsed.lines);

        const formatted = parsed.formatStack(5);
        const lines = stack.split("\n");
        assert.equal(formatted, lines.slice(0, 6).join("\n"));
    });

    it("formatting a parsed stack with multiple lines in the message should result in the original stack", function () {
        const sampleStack = "expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`\n" +
        "    actual: darkness\n" +
        "    expected: friend\n" +
        "\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at assert (./core/src/assert/assertClass.ts:120:19)\n" +
        "    at ./core/test/src/assert/assert.test.ts:52:23\n" +
        "    at checkError (./core/test/src/support/checkError.ts:57:9)\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at callFn (./common/temp/node_modules/mocha/lib/runnable.js:364:21)\n" +
        "    at Test.Runnable.run (./common/temp/node_modules/mocha/lib/runnable.js:352:5)\n" +
        "    at Runner.runTest (./common/temp/node_modules/mocha/lib/runner.js:677:10)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:800:12\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:592:14)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:602:7\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:485:14)\n" +
        "    at Immediate._onImmediate (./common/temp/node_modules/mocha/lib/runner.js:570:5)\n" +
        "    at processImmediate (node:internal/timers:478:21)\n";
        const parsed = parseStack(sampleStack);

        assert.strictEqual(parsed.stack, sampleStack);
        assert.isNotNull(parsed);
        assert.isNotNull(parsed.message);
        assert.isNotNull(parsed.trailMessage);
        assert.isArray(parsed.lines);

        assert(parsed.formatStack(), sampleStack);
    });

    it("formatting a parsed stack with multiple lines in the message should result in the original stack with the limit", function () {
        const sampleStack = "expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`\n" +
        "    actual: darkness\n" +
        "    expected: friend\n" +
        "\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at assert (./core/src/assert/assertClass.ts:120:19)\n" +
        "    at ./core/test/src/assert/assert.test.ts:52:23\n" +
        "    at checkError (./core/test/src/support/checkError.ts:57:9)\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at callFn (./common/temp/node_modules/mocha/lib/runnable.js:364:21)\n" +
        "    at Test.Runnable.run (./common/temp/node_modules/mocha/lib/runnable.js:352:5)\n" +
        "    at Runner.runTest (./common/temp/node_modules/mocha/lib/runner.js:677:10)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:800:12\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:592:14)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:602:7\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:485:14)\n" +
        "    at Immediate._onImmediate (./common/temp/node_modules/mocha/lib/runner.js:570:5)\n" +
        "    at processImmediate (node:internal/timers:478:21)\n";
        const parsed = parseStack(sampleStack);

        assert.strictEqual(parsed.stack, sampleStack);
        assert.isNotNull(parsed);
        assert.isNotNull(parsed.message);
        assert.isNotNull(parsed.trailMessage);
        assert.isArray(parsed.lines);

        const formatted = parsed.formatStack(5);
        const lines = sampleStack.split("\n");
        assert.equal(formatted, lines.slice(0, 9).join("\n"));
    });

    it("parsing a stack with no stack should return undefined", function () {
        const parsed = parseStack(undefined);

        assert.strictEqual(parsed.stack, undefined);
        assert.isNotNull(parsed);
        assert.isEmpty(parsed.message);
        assert.isEmpty(parsed.trailMessage);
        assert.isArray(parsed.lines);
        assert.equal(parsed.lines.length, 0);
        assert.equal(parsed.formatStack(), "");
    });

    it("parsing a stack with no stack should return null", function () {
        const parsed = parseStack(null as any);

        assert.strictEqual(parsed.stack, null);
        assert.isNotNull(parsed);
        assert.isEmpty(parsed.message);
        assert.isEmpty(parsed.trailMessage);
        assert.isArray(parsed.lines);
        assert.equal(parsed.lines.length, 0);
        assert.equal(parsed.formatStack(), "");
    });

    it("parsing a stack with no stack should return an empty string", function () {
        const parsed = parseStack("");

        assert.strictEqual(parsed.stack, "");
        assert.isNotNull(parsed);
        assert.isEmpty(parsed.message);
        assert.isEmpty(parsed.trailMessage);
        assert.isArray(parsed.lines);
        assert.equal(parsed.lines.length, 0);
        assert.equal(parsed.formatStack(), "");
    });

    it("parsing a stack with no stack should return an whitespace string", function () {
        const parsed = parseStack("    ");

        assert.strictEqual(parsed.stack, "    ");
        assert.isNotNull(parsed);
        assert.equal(parsed.message, "    ");
        assert.isEmpty(parsed.trailMessage);
        assert.isArray(parsed.lines);
        assert.equal(parsed.lines.length, 0);
        assert.equal(parsed.formatStack(), "    ");
    });

    it("parsing a stack with trailing message should return the message", function () {
        const sampleStack = "expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`\n" +
        "    actual: darkness\n" +
        "    expected: friend\n" +
        "\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at assert (./core/src/assert/assertClass.ts:120:19)\n" +
        "    at ./core/test/src/assert/assert.test.ts:52:23\n" +
        "    at checkError (./core/test/src/support/checkError.ts:57:9)\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at callFn (./common/temp/node_modules/mocha/lib/runnable.js:364:21)\n" +
        "    at Test.Runnable.run (./common/temp/node_modules/mocha/lib/runnable.js:352:5)\n" +
        "    at Runner.runTest (./common/temp/node_modules/mocha/lib/runner.js:677:10)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:800:12\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:592:14)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:602:7\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:485:14)\n" +
        "    at Immediate._onImmediate (./common/temp/node_modules/mocha/lib/runner.js:570:5)\n" +
        "    at processImmediate (node:internal/timers:478:21)\n" +
        "\n" +
        "This is a trailing message";

        const parsed = parseStack(sampleStack);
        assert.strictEqual(parsed.stack, sampleStack);
        assert.isNotNull(parsed);
        assert.isNotNull(parsed.message);
        assert.isNotNull(parsed.trailMessage);
        assert.isArray(parsed.lines);

        assert.equal(parsed.lines.length, 14, dumpObj(parsed.lines));
        assert.equal(parsed.message, "expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`\n" +
        "    actual: darkness\n" +
        "    expected: friend\n");
        assert.equal(parsed.lines[0], "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)");
        assert.equal(parsed.lines[1], "    at assert (./core/src/assert/assertClass.ts:120:19)");
        assert.equal(parsed.trailMessage, "\nThis is a trailing message");
        expect(parsed.formatStack(5)).equals("expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`\n" +
            "    actual: darkness\n" +
            "    expected: friend\n" +
            "\n" +
            "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
            "    at assert (./core/src/assert/assertClass.ts:120:19)\n" +
            "    at ./core/test/src/assert/assert.test.ts:52:23\n" +
            "    at checkError (./core/test/src/support/checkError.ts:57:9)\n" +
            "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
            "\n" +
            "This is a trailing message");

        // Check the full stack with all parsed lines
        expect(parsed.formatStack(99)).equals(sampleStack);
    });

    describe("given the error's message", function () {
        const frames = "    at first (./a.ts:1:2)\n    at second (./b.ts:3:4)";

        it("should tell a message with lines like frames apart from them", function () {
            const message = "Told:\n    at lunch\nand then\n    at home";
            const parsed = parseStack("MyError: " + message + "\n" + frames, message);

            assert.equal(parsed.name, "MyError");
            assert.equal(parsed.message, message);
            assert.deepEqual(parsed.lines, frames.split("\n"));
            assert.equal(parsed.formatStack(), "MyError: " + message + "\n" + frames);
        });

        it("should keep the text that follows the frames", function () {
            const parsed = parseStack("MyError: boo\n" + frames + "\nInner Exception: that\n    at third (./c.ts:5:6)", "boo");

            assert.equal(parsed.lines.length, 2);
            assert.equal(parsed.trailMessage, "Inner Exception: that\n    at third (./c.ts:5:6)");
        });

        it("should take a message with no name before it", function () {
            const parsed = parseStack("boo\n" + frames, "boo");

            assert.equal(parsed.name, "<unknown>");
            assert.equal(parsed.message, "boo");
            assert.equal(parsed.lines.length, 2);
        });

        it("should not take a later line with the same text for the message", function () {
            const parsed = parseStack("MyError: other\n    at first (./first.ts:1:2)", "first");

            assert.equal(parsed.message, "other", "the stack's own header is kept");
            assert.deepEqual(parsed.lines, ["    at first (./first.ts:1:2)"]);
        });

        it("should take a stack with no header, as Firefox and Safari give, as frames alone", function () {
            const stack = "first@http://localhost/a.js:1:2\nsecond@http://localhost/b.js:3:4";
            const parsed = parseStack(stack, "boo");

            assert.equal(parsed.message, "boo");
            assert.deepEqual(parsed.lines, stack.split("\n"));
        });

        it("should take a stack with no header whose first frame starts as the message does as frames alone", function () {
            const stack = "customError@http://localhost/a.js:1:2\nsecond@http://localhost/b.js:3:4";

            ["custom", "c", "customError"].forEach((message) => {
                const parsed = parseStack(stack, message);

                assert.equal(parsed.message, message);
                assert.deepEqual(parsed.lines, stack.split("\n"), "no frame is taken for the message " + message);
            });
        });

        it("should not take a name that starts as the message does for the message", function () {
            const parsed = parseStack("TimeoutError: Timeout\n" + frames, "Timeout");

            assert.equal(parsed.name, "TimeoutError");
            assert.equal(parsed.message, "Timeout");
            assert.deepEqual(parsed.lines, frames.split("\n"));
        });

        it("should take a stack of the message alone as having no frames", function () {
            const parsed = parseStack("MyError: boo", "boo");

            assert.equal(parsed.name, "MyError");
            assert.equal(parsed.message, "boo");
            assert.equal(parsed.lines.length, 0);
        });
    });

    it("validate trimming of stack", function () {
        const sampleStack = "expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`\n" +
        "    actual: darkness\n" +
        "    expected: friend\n" +
        "\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at assert (./core/src/assert/assertClass.ts:120:19)\n" +
        "    at ./core/test/src/assert/assert.test.ts:52:23\n" +
        "    at checkError (./core/test/src/support/checkError.ts:57:9)\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at callFn (./common/temp/node_modules/mocha/lib/runnable.js:364:21)\n" +
        "    at Test.Runnable.run (./common/temp/node_modules/mocha/lib/runnable.js:352:5)\n" +
        "    at Runner.runTest (./common/temp/node_modules/mocha/lib/runner.js:677:10)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:800:12\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:592:14)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:602:7\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:485:14)\n" +
        "    at Immediate._onImmediate (./common/temp/node_modules/mocha/lib/runner.js:570:5)\n" +
        "    at processImmediate (node:internal/timers:478:21)\n" +
        "\n" +
        "This is a trailing message";

        const parsed = parseStack(sampleStack);
        assert.strictEqual(parsed.stack, sampleStack);
        assert.isNotNull(parsed);
        assert.isNotNull(parsed.message);
        assert.isNotNull(parsed.trailMessage);
        assert.isArray(parsed.lines);

        assert.equal(parsed.lines.length, 14, dumpObj(parsed.lines));
        assert.equal(parsed.message, "expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`\n" +
        "    actual: darkness\n" +
        "    expected: friend\n");
        assert.equal(parsed.lines[0], "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)");
        assert.equal(parsed.lines[1], "    at assert (./core/src/assert/assertClass.ts:120:19)");
        assert.equal(parsed.trailMessage, "\nThis is a trailing message");

        parsed.trimStack("assert");

        expect(parsed.formatStack(5)).equals("expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`\n" +
            "    actual: darkness\n" +
            "    expected: friend\n" +
            "\n" +
            "    at assert (./core/src/assert/assertClass.ts:120:19)\n" +
            "    at ./core/test/src/assert/assert.test.ts:52:23\n" +
            "    at checkError (./core/test/src/support/checkError.ts:57:9)\n" +
            "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
            "    at callFn (./common/temp/node_modules/mocha/lib/runnable.js:364:21)\n" +
            "\n" +
            "This is a trailing message");

        parsed.trimStack("checkError");

        expect(parsed.formatStack(5)).equals("expected error stack to not contain internal frames - \"AssertionFailure: expected hello to equal `friend`\n" +
            "    actual: darkness\n" +
            "    expected: friend\n" +
            "\n" +
            "    at checkError (./core/test/src/support/checkError.ts:57:9)\n" +
            "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
            "    at callFn (./common/temp/node_modules/mocha/lib/runnable.js:364:21)\n" +
            "    at Test.Runnable.run (./common/temp/node_modules/mocha/lib/runnable.js:352:5)\n" +
            "    at Runner.runTest (./common/temp/node_modules/mocha/lib/runner.js:677:10)\n" +
                "\n" +
            "This is a trailing message");
    });

    it("validate removing inner stack", function () {
        const sampleStack = "sample with Inner Exception - \"AssertionFailure: expected hello to equal `friend`\n" +
        "    actual: darkness\n" +
        "    expected: friend\n" +
        "\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at assert (./core/src/assert/assertClass.ts:120:19)\n" +
        "    at ./core/test/src/assert/assert.test.ts:52:23\n" +
        "    at checkError (./core/test/src/support/checkError.ts:57:9)\n" +
        "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at callFn (./common/temp/node_modules/mocha/lib/runnable.js:364:21)\n" +
        "    at Test.Runnable.run (./common/temp/node_modules/mocha/lib/runnable.js:352:5)\n" +
        "    at Runner.runTest (./common/temp/node_modules/mocha/lib/runner.js:677:10)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:800:12\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:592:14)\n" +
        "    at ./common/temp/node_modules/mocha/lib/runner.js:602:7\n" +
        "    at next (./common/temp/node_modules/mocha/lib/runner.js:485:14)\n" +
        "    at Immediate._onImmediate (./common/temp/node_modules/mocha/lib/runner.js:570:5)\n" +
        "    at processImmediate (node:internal/timers:478:21)\n" +
        "\n" +
        "Inner Exception\n" +
        "    at InnerContext.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at InnerAssert (./core/src/assert/assertClass.ts:120:19)\n" +
        "    at InnerEx./core/test/src/assert/assert.test.ts:52:23\n" +
        "    at InnerCheckError (./core/test/src/support/checkError.ts:57:9)\n" +
        "    at InnerContext.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
        "    at InnerCallFn (./common/temp/node_modules/mocha/lib/runnable.js:364:21)\n" +
        "    at InnerTest.Runnable.run (./common/temp/node_modules/mocha/lib/runnable.js:352:5)\n" +
        "\n";

        const parsed = parseStack(sampleStack);
        assert.strictEqual(parsed.stack, sampleStack);
        assert.isNotNull(parsed);
        assert.isNotNull(parsed.message);
        assert.isNotNull(parsed.trailMessage);
        assert.isArray(parsed.lines);

        assert.equal(parsed.lines.length, 14, dumpObj(parsed.lines));
        assert.equal(parsed.formatStack(99), sampleStack);
        assert.equal(parsed.removeInnerStack().formatStack(99),
            "sample with Inner Exception - \"AssertionFailure: expected hello to equal `friend`\n" +
            "    actual: darkness\n" +
            "    expected: friend\n" +
            "\n" +
            "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
            "    at assert (./core/src/assert/assertClass.ts:120:19)\n" +
            "    at ./core/test/src/assert/assert.test.ts:52:23\n" +
            "    at checkError (./core/test/src/support/checkError.ts:57:9)\n" +
            "    at Context.<anonymous> (./core/test/src/assert/assert.test.ts:51:23)\n" +
            "    at callFn (./common/temp/node_modules/mocha/lib/runnable.js:364:21)\n" +
            "    at Test.Runnable.run (./common/temp/node_modules/mocha/lib/runnable.js:352:5)\n" +
            "    at Runner.runTest (./common/temp/node_modules/mocha/lib/runner.js:677:10)\n" +
            "    at ./common/temp/node_modules/mocha/lib/runner.js:800:12\n" +
            "    at next (./common/temp/node_modules/mocha/lib/runner.js:592:14)\n" +
            "    at ./common/temp/node_modules/mocha/lib/runner.js:602:7\n" +
            "    at next (./common/temp/node_modules/mocha/lib/runner.js:485:14)\n" +
            "    at Immediate._onImmediate (./common/temp/node_modules/mocha/lib/runner.js:570:5)\n" +
            "    at processImmediate (node:internal/timers:478:21)");
    });
});