/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { EventEmitter } from "events";
import { assert } from "@nevware21/tripwire";
import { _readRequestBody } from "../../../src/server/readRequestBody";

function fakeRequest(headers?: { [name: string]: string }): { request: any; req: EventEmitter } {
    const req: any = new EventEmitter();
    req.headers = headers;

    return {
        req,
        request: { req }
    };
}

/** Whether `pending` has settled, once what is queued so far has run. */
async function settled(pending: PromiseLike<any>): Promise<boolean> {
    let done = false;
    pending.then(() => {
        done = true;
    }, () => {
        done = true;
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    return done;
}

describe("server readRequestBody", () => {
    it("collects buffer and string chunks into one utf8 string", async () => {
        const { request, req } = fakeRequest();
        const pending = _readRequestBody(request, 1024);

        req.emit("data", Buffer.from("hel"));
        req.emit("data", "lo ");
        req.emit("data", Buffer.from("wörld", "utf8"));
        req.emit("end");

        assert.equal(await pending, "hello wörld");
    });

    it("resolves to an empty string for a body without data", async () => {
        const { request, req } = fakeRequest();
        const pending = _readRequestBody(request, 1024);

        req.emit("end");

        assert.equal(await pending, "");
    });

    it("rejects when the request errors", async () => {
        const { request, req } = fakeRequest();
        const pending = _readRequestBody(request, 1024);
        const failure = new Error("socket reset");

        req.emit("data", "partial");
        req.emit("error", failure);

        let caught: any = null;
        try {
            await pending;
        } catch (e) {
            caught = e;
        }

        assert.equal(caught, failure);
    });

    it("keeps a body no longer than the limit it is given", async () => {
        const { request, req } = fakeRequest({ "content-length": "5" });
        const pending = _readRequestBody(request, 5);

        req.emit("data", "12345");
        req.emit("end");

        assert.equal(await pending, "12345");
    });

    it("answers null as soon as a body passes its limit, without waiting for the rest of it", async () => {
        const { request, req } = fakeRequest();
        const pending = _readRequestBody(request, 5);

        req.emit("data", "1234");
        assert.isFalse(await settled(pending), "still within the limit");
        req.emit("data", "56");
        assert.isTrue(await settled(pending), "answered before the body ends");
        assert.isNull(await pending);

        // The rest is read and dropped, and its end changes nothing
        req.emit("data", "789");
        req.emit("end");
        assert.isNull(await pending);
    });

    it("answers null at once for a body that declares itself longer than its limit", async () => {
        const { request } = fakeRequest({ "content-length": "6" });
        const pending = _readRequestBody(request, 5);

        assert.isTrue(await settled(pending), "before any of it arrives");
        assert.isNull(await pending);
    });
});
