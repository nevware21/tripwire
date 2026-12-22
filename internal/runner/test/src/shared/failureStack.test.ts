/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { assert } from "@nevware21/tripwire";
import { failureFrames, failureLines, failureMessage, splitStack, thrownMessage } from "../../../src/shared/failureStack";

const FRAMES = [ "    at first (/proj/a.ts:1:2)", "    at second (/proj/b.ts:3:4)", "    at /proj/c.ts:5:6" ];

/**
 * A failure is printed as its message and the first few frames of its stack. Where the one ends and the
 * other starts is told by the message itself, as a message can have any number of lines, of any kind.
 */
describe("shared failure stack", () => {
    describe("splitStack", () => {
        it("takes the name and the message as the header, and the rest as frames", () => {
            assert.deepEqual(splitStack([ "TypeError: it broke" ].concat(FRAMES).join("\n"), "it broke"), { header: [ "TypeError: it broke" ], frames: FRAMES });
            assert.deepEqual(splitStack([ "it broke" ].concat(FRAMES).join("\n"), "it broke"), { header: [ "it broke" ], frames: FRAMES });
        });

        it("is not misled by a message of several lines, some of which look like frames", () => {
            const message = "expected one of:\n    at the start\n    at the end\n  user@host:12:34";

            const parts = splitStack("AssertionError: " + message + "\n" + FRAMES.join("\n"), message);

            assert.equal(parts.header.join("\n"), "AssertionError: " + message);
            assert.deepEqual(parts.frames, FRAMES);
        });

        it("finds a message whose details were added after the stack was made", () => {
            const message = "expected 1 to equal\n    at least 2";

            const parts = splitStack("AssertionError: " + message + "\n" + FRAMES.join("\n"), message + " ::: running \"equal()\" with (1)");

            assert.equal(parts.header.length, 2);
            assert.deepEqual(parts.frames, FRAMES);
        });

        it("goes by the first of V8's frames when the stack has another message, or none", () => {
            assert.deepEqual(splitStack([ "Error: as it was", "on two lines" ].concat(FRAMES).join("\n"), "as it is now").frames, FRAMES);
            assert.deepEqual(splitStack([ "Error" ].concat(FRAMES).join("\n"), "").frames, FRAMES);
            assert.deepEqual(splitStack([ "Error: at the place" ].concat(FRAMES).join("\n"), "place").frames, FRAMES, "only the error's name comes before its message");
        });

        it("takes all of a stack without a header, as Firefox and Safari write one, as frames", () => {
            const frames = [ "fails@http://localhost:8080/test/a.test.js:3:9", "http://localhost:8080/runner.js:10:2", "" ];

            assert.deepEqual(splitStack(frames.join("\n"), "it broke"), { header: [], frames: frames });
        });

        it("takes a stack with no frames as all header", () => {
            assert.deepEqual(splitStack("only\ntext", "other"), { header: [ "only", "text" ], frames: [] });
        });
    });

    describe("failureFrames", () => {
        it("gives the first five frames, or as many as it is asked for", () => {
            const error = { message: "many\nlines\nof\nmessage\nin\nall", stack: "" };
            const frames = FRAMES.concat(FRAMES);
            error.stack = "Error: " + error.message + "\n" + frames.join("\n");

            assert.deepEqual(failureFrames(error), frames.slice(0, 5));
            assert.deepEqual(failureFrames(error, 2), frames.slice(0, 2));
        });

        it("gives none for what has no stack", () => {
            assert.deepEqual(failureFrames(null), []);
            assert.deepEqual(failureFrames({ message: "no stack" }), []);
            assert.deepEqual(failureFrames({ message: "odd", stack: 42 }), []);
        });

        it("copes with a message that is not text", () => {
            assert.deepEqual(failureFrames({ message: 42, stack: "Error: 42\n" + FRAMES.join("\n") }), FRAMES);
        });
    });

    describe("failureMessage and failureLines", () => {
        it("says when the test did not throw the error itself", () => {
            assert.equal(failureMessage({ message: "broke" }), "broke");
            assert.equal(failureMessage({ message: "broke", uncaught: true }), "Uncaught error: broke");
            assert.equal(failureMessage("only text"), "only text");
        });

        it("gives the message as it was thrown, without that mark", () => {
            assert.equal(thrownMessage({ message: "broke", uncaught: true }), "broke");
            assert.equal(thrownMessage("only text"), "only text");
        });

        it("gives the message, line by line, and the frames", () => {
            assert.deepEqual(failureLines({ message: "a\nb", stack: "Error: a\nb\n" + FRAMES[0] }), [ "a", "b", FRAMES[0] ]);
            assert.deepEqual(failureLines(null), []);
        });
    });
});
