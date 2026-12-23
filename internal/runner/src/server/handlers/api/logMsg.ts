/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { doAwait, IPromise } from "@nevware21/ts-async";
import { arrForEach, asString, isArray } from "@nevware21/ts-utils";
import { IServerRequest } from "../../../interfaces/IServerRequest";
import { _readRequestBody } from "../../readRequestBody";

interface ILogMessage {
    entries?: ILogEntry[] | ILogEntry;
}

interface ILogEntry {
    level?: string;
    message?: string;
}

// The longest batch of log lines kept, in MB: far more than a page sends at once, and close to the
// longest string Node can hold. Only the runner's own page can send one (see _refuseRequest)
const _MAX_LOG_MB = 512;

/**
 * The page's `api/log`: a POST of `{ entries: [{ level, message }] }`, or of one entry, writes each
 * entry's message to the runner's output; a body that is not JSON, though sent as JSON, is written as
 * it is. The server has already refused a POST that is not the page's own (see _refuseRequest).
 */
export function logApiHandler(request: IServerRequest): IPromise<void> | void {
    const res = request.res;

    if (request.method.isPost) {
        return doAwait(_readRequestBody(request, _MAX_LOG_MB * 1024 * 1024), (body) => {
            if (body === null) {
                request.context.logMsg("(the page's log lines were not shown: they are longer than " + _MAX_LOG_MB + " MB)");
                res.statusCode = 413;
                res.end();
                return;
            }

            let msg: ILogMessage = {};
            try {
                msg = body ? JSON.parse(body) : {} as ILogMessage;
            } catch (e) {
                msg = {
                    entries: [{
                        level: "log",
                        message: body
                    }]
                };
            }

            const entries: ILogEntry[] = msg && isArray(msg.entries) ? msg.entries : [msg as ILogEntry];
            arrForEach(entries, (entry) => {
                const message = entry && entry.message !== undefined ? asString(entry.message) : "";

                (request.context.logPage || request.context.logMsg)(message);
            });

            res.statusCode = 204;
            res.end();
        });
    } else {
        res.statusCode = 404;
        res.end("Not Found");
    }
}
