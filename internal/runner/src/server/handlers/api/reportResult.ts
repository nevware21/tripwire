/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { doAwait, IPromise } from "@nevware21/ts-async";
import { IServerRequest } from "../../../interfaces/IServerRequest";
import { _readRequestBody } from "../../readRequestBody";

// The longest result kept, in MB: far more than the largest suite's, coverage and the sources its maps
// carry included, and close to the longest string Node can hold. Only the runner's own page can send one
// (see _refuseRequest), so this is a bound on a page gone wrong, not on another site
const _MAX_RESULT_MB = 512;

/**
 * The page's `api/result`: a POST ends the run with the result it holds (see IServerContext.onComplete),
 * or with an error when the result is far too long to be one. The server has already refused a POST
 * that is not the page's own (see _refuseRequest), so no other site's page can report a run's results.
 */
export function _reportResultApiHandler(request: IServerRequest): IPromise<void> | void {
    const res = request.res;

    if (request.method.isPost) {
        return doAwait(_readRequestBody(request, _MAX_RESULT_MB * 1024 * 1024), (body) => {
            let result: any = {};
            if (body === null) {
                result = {
                    error: "the run's result was not kept: it is longer than " + _MAX_RESULT_MB + " MB"
                };
                // Answered with why, for the page to say so: the run ends with this error
                res.statusCode = 413;
                res.setHeader("content-type", "application/json; charset=utf-8");
                res.end(JSON.stringify({ error: result.error }));
            } else {
                try {
                    result = body ? JSON.parse(body) : {};
                } catch (e) {
                    result = {
                        error: body
                    };
                }

                res.statusCode = 202;
                res.end();
            }

            request.context.onComplete(result);
        });
    } else {
        res.statusCode = 404;
        res.end("Not Found");
    }
}
