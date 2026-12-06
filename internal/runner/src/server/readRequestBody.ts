/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { createPromise, IPromise } from "@nevware21/ts-async";
import { asString } from "@nevware21/ts-utils";
import { IServerRequest } from "../interfaces/IServerRequest";
import { Buffer } from "buffer";

/**
 * Reads the request's whole body as text. A body longer than `maxBytes` resolves null as soon as it is
 * known to be -- from the length the request declares, or as it arrives -- so the client is answered
 * without waiting for it; the rest is read and dropped, none of it kept. So does a body too long for
 * Node to hold as one string.
 */
export function _readRequestBody(request: IServerRequest, maxBytes: number): IPromise<string | null> {
    return createPromise((resolve, reject) => {
        const req = request.req;
        let chunks: Buffer[] = [];
        let length = 0;
        let tooLong = false;

        function _tooLong() {
            tooLong = true;
            chunks = [];
            resolve(null);
        }

        // 0 for a request that declares no length (and NaN for a length that is no number), which no
        // limit is smaller than: such a body is measured as it arrives
        const declared = +asString((req.headers && req.headers["content-length"]) || "");
        if (declared > maxBytes) {
            _tooLong();
        }

        req.on("data", (chunk: Buffer | string) => {
            if (!tooLong) {
                const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                length += data.length;
                if (length > maxBytes) {
                    _tooLong();
                } else {
                    chunks.push(data);
                }
            }
        });

        req.on("end", () => {
            if (!tooLong) {
                let text: string | null = null;
                try {
                    text = Buffer.concat(chunks).toString("utf8");
                } catch (e) {
                    // Longer than the longest string Node can hold (about 512 MB): too long to keep,
                    // as one over the limit is
                }

                resolve(text);
            }
        });

        req.on("error", reject);
    });
}
