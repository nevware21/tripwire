/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { asString, strReplace, strSubstring } from "@nevware21/ts-utils";
import { _isOwnHost, hostNameOf, isAllowedHost } from "./hostNames";

/** As much of a refused request's host or URL as the error and the log line say: a header may be 16 KB. */
const _MAX_SAID = 100;

/** `text` cut to _MAX_SAID characters, ending in "..." when it was longer: a refused request's host or URL. */
export function _shorten(text: string): string {
    return text.length > _MAX_SAID ? strSubstring(text, 0, _MAX_SAID - 3) + "..." : text;
}

/**
 * `text`, taken from a request, with each character that is not printable ASCII as "?": a crafted
 * request's bytes are not for the terminal that shows the runner's output to read.
 */
export function _printable(text: string): string {
    return strReplace(text, /[^\x21-\x7e]/g, "?");
}

/** Why the server refused a request: the status and error it answers with. */
export interface IRefusedRequest {
    status: number;
    error: string;

    /**
     * The name that is why, for --allowed-host: the one the request was sent to, or the one its page was
     * reached by, which is neither this machine's nor one the run allows.
     */
    reachedAs?: string;
}

/**
 * Why a request is refused before any handler sees it, or null.
 *
 * Every request must be addressed to this machine by a name of its own or one the run allows (see
 * _isOwnHost). Another site's page that has pointed its own name at this machine (DNS rebinding) is,
 * to its browser, the same origin as this server, so without this it could read every file the server
 * serves -- the project's sources, and whatever else is under the server root -- and post to it.
 *
 * A POST -- a result, a log line, an Appearance choice -- must also be JSON, which a page on another
 * site cannot send without the browser first asking this server, which never agrees; and, when it says
 * which page sent it, come from a page this server served: one reached by the name the POST was sent
 * to, or by a name the run allows. So no other site the browser has open can report a run's results,
 * or change what the runner keeps. The page a tunnel or port forwarder serves under a name of its own
 * sends to this server under that name or, when the forwarder passes requests on as sent to this
 * machine (`localhost`), under this machine's: the page is the runner's once its name is allowed.
 *
 * @param method - The request's method, as the server read it.
 * @param bindAddress - The address the server listens on, a name a request may address it by.
 * @param allowedHosts - The other names it may be addressed by (--allowed-host), from parseAllowedHost.
 */
export function _refuseRequest(req: any, method: string, bindAddress: string | undefined, allowedHosts: string[] | undefined): IRefusedRequest | null {
    const headers = (req && req.headers) || {};
    if (!_isOwnHost(headers.host, bindAddress, allowedHosts)) {
        // The name alone, as --allowed-host takes it: without the port the page was reached on. A header
        // that is no host -- a name is printable already -- is said as it came, quoted, in printable
        // characters alone. Either is cut short when it goes on, as no name anyone would allow does
        const name = hostNameOf(headers.host);
        const reachedAs = name ? _shorten(name) : "\"" + _shorten(_printable(asString(headers.host))) + "\"";

        return {
            status: 403,
            error: "this server answers only to this machine's own names: it was reached as " + reachedAs +
                ", which is not one -- add that name with --allowed-host",
            reachedAs: reachedAs
        };
    }

    if (method !== "POST") {
        return null;
    }

    if (!/^application\/json\s*(;|$)/i.test(asString(headers["content-type"] || ""))) {
        return { status: 415, error: "expected a JSON body (content-type: application/json)" };
    }

    const origin = headers.origin;
    if (origin !== undefined && origin !== "null") {
        let host = null;
        try {
            host = new URL(asString(origin)).host;
        } catch (e) {
            // Not a URL: refused below
        }

        const pageName = host ? hostNameOf(host) : "";
        if (!host || (host !== headers.host && !isAllowedHost(pageName, allowedHosts))) {
            if (pageName && pageName !== hostNameOf(headers.host)) {
                // A page reached by another name -- a forwarder's, which passed the POST on as sent to
                // this machine -- is the runner's only once that name is allowed, as --allowed-host does
                const reachedAs = _shorten(pageName);

                return {
                    status: 403,
                    error: "only the runner's own page may send to this server: this came from a page reached as " + reachedAs +
                        ", which is not the name it was sent to -- add that name with --allowed-host",
                    reachedAs: reachedAs
                };
            }

            return { status: 403, error: "only the runner's own page may send to this server" };
        }
    }

    return null;
}
