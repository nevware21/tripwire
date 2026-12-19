/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { assert } from "@nevware21/tripwire";
import { _printable, _refuseRequest } from "../../../src/server/requestGuard";

/**
 * Which requests the server refuses before any handler sees them: any sent to a name that is not this
 * machine's (another site's page pointed at it), and any POST that is not JSON, or comes from a page
 * that is not this server's -- one reached by neither the name it was sent to nor one the run allows.
 */
describe("server requestGuard", () => {
    const req = (headers: { [name: string]: string }) => ({ headers: headers });
    const json = { "content-type": "application/json; charset=utf-8", host: "127.0.0.1:4000" };
    const hostError = (host: string) => "this server answers only to this machine's own names: it was reached as " + host +
        ", which is not one -- add that name with --allowed-host";

    it("answers any request sent to this machine, and a request that names no host", () => {
        [ "GET", "HEAD", "OPTIONS", "PUT" ].forEach((method) => {
            assert.isNull(_refuseRequest(req({ host: "127.0.0.1:4000" }), method, undefined, undefined), method);
            assert.isNull(_refuseRequest(req({ host: "localhost:4000" }), method, undefined, undefined), method);
        });
        assert.isNull(_refuseRequest(req({}), "GET", undefined, undefined), "an HTTP/1.0 client, which no browser is");
        assert.isNull(_refuseRequest(null, "GET", undefined, undefined));
    });

    it("refuses any request sent to a name that is not this machine's, whatever its method, naming it for --allowed-host", () => {
        [ "GET", "HEAD", "POST", "PUT" ].forEach((method) => {
            const refused = _refuseRequest(req({ ...json, host: "Rebound.attacker.example:4000", origin: "http://rebound.attacker.example:4000" }), method, undefined, undefined);
            assert.equal(refused && refused.status, 403, method);
            assert.equal(refused && refused.reachedAs, "rebound.attacker.example", "the name alone, as --allowed-host takes it: " + method);
            assert.equal(refused && refused.error, hostError("rebound.attacker.example"), method);
        });

        assert.isNull(_refuseRequest(req({ host: "tests:4000" }), "GET", undefined, [ "tests" ]), "a name the run allows");
        assert.isNull(_refuseRequest(req({ host: "devbox:4000" }), "GET", "devbox", undefined), "the name the server was bound to");
    });

    it("refuses a request whose host is no host at all, which no browser sends, naming it as it came -- quoted, in printable characters", () => {
        [ ":4000", "[]", "[::1]x" ].forEach((host) => {
            const refused = _refuseRequest(req({ host: host }), "GET", undefined, undefined);
            assert.equal(refused && refused.status, 403, host);
            assert.equal(refused && refused.reachedAs, "\"" + host + "\"", host);
            assert.includes(refused && refused.error, "reached as \"" + host + "\",");
        });

        const bytes = _refuseRequest(req({ host: "a b" + String.fromCharCode(0x9b, 0x1b) + "x" }), "GET", undefined, undefined);
        assert.equal(bytes && bytes.reachedAs, "\"a?b??x\"", "a space, a C1 control (a terminal's CSI) and an escape are no terminal's to read");
        assert.equal(_refuseRequest(req({ host: "" }), "GET", undefined, undefined).reachedAs, "\"\"", "an empty header");

        const c1 = _refuseRequest(req({ host: String.fromCharCode(0x9b) + "31mevil.example:4000" }), "GET", undefined, undefined);
        assert.equal(c1 && c1.reachedAs, "\"?31mevil.example:4000\"", "a C1 control in what reads as a name is no host either");
        assert.includes(c1 && c1.error, "reached as \"?31mevil.example:4000\",");
    });

    it("keeps a request's text to printable ASCII, for the terminal that shows it", () => {
        assert.equal(_printable("/a/b.js?x=1&y=~"), "/a/b.js?x=1&y=~", "as it came, when it is printable");
        assert.equal(_printable("/a b" + String.fromCharCode(0x1b, 0x7f, 0x9b, 0xe9, 0x263a) + "c"), "/a?b?????c");
    });

    it("cuts a long host short in what it says, as no name anyone would allow goes on so", () => {
        const long = new Array(201).join("a") + ".example";
        const named = _refuseRequest(req({ host: long + ":4000" }), "GET", undefined, undefined);
        assert.equal(named && named.reachedAs, new Array(98).join("a") + "...", "a name: 100 characters, ending in ...");
        assert.equal(named && named.error, hostError(new Array(98).join("a") + "..."));

        const noHost = _refuseRequest(req({ host: "[" + long }), "GET", undefined, undefined);
        assert.equal(noHost && noHost.reachedAs, "\"[" + new Array(97).join("a") + "...\"", "no host: cut inside its quotes");
        assert.equal(_refuseRequest(req({ host: new Array(101).join("a") }), "GET", undefined, undefined).reachedAs, new Array(101).join("a"), "100 characters is said whole");
    });

    it("takes JSON posted to this machine by a page it served, or by a page that does not say", () => {
        assert.isNull(_refuseRequest(req(json), "POST", undefined, undefined));
        assert.isNull(_refuseRequest(req({ ...json, origin: "http://127.0.0.1:4000" }), "POST", undefined, undefined));
        assert.isNull(_refuseRequest(req({ ...json, origin: "null" }), "POST", undefined, undefined), "a sandboxed frame or a file, which must still send JSON");
        assert.isNull(_refuseRequest(req({ ...json, "content-type": "Application/JSON" }), "POST", undefined, undefined), "in any case");
        assert.isNull(_refuseRequest(req({ ...json, host: "tests:4000", origin: "http://tests:4000" }), "POST", undefined, [ "tests" ]), "to a name the run allows");
    });

    it("refuses a POST of anything but JSON, which another site's page can send without asking first", () => {
        [ "text/plain", "text/plain;charset=UTF-8", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "application/jsonp", "" ].forEach((type) => {
            const refused = _refuseRequest(req({ ...json, "content-type": type }), "POST", undefined, undefined);
            assert.equal(refused && refused.status, 415, type);
        });
        assert.isNull(_refuseRequest(req({ host: "127.0.0.1:4000", "content-type": "text/plain" }), "GET", undefined, undefined), "only a POST's body is asked of");
    });

    it("refuses a POST from a page on another port, or one whose origin is not a URL", () => {
        [ "http://127.0.0.1:4001", "not a url" ].forEach((origin) => {
            const refused = _refuseRequest(req({ ...json, origin: origin }), "POST", undefined, undefined);
            assert.equal(refused && refused.status, 403, origin);
            assert.equal(refused && refused.error, "only the runner's own page may send to this server", origin);
            assert.isUndefined(refused && refused.reachedAs, "the name is not why");
        });
    });

    it("refuses a POST from a page reached by another name, naming it for --allowed-host", () => {
        const pageError = (name: string) => "only the runner's own page may send to this server: this came from a page reached as " + name +
            ", which is not the name it was sent to -- add that name with --allowed-host";

        [ [ "https://example.com", "example.com" ], [ "https://Box-4000.app.github.dev", "box-4000.app.github.dev" ] ].forEach(([ origin, name ]) => {
            const refused = _refuseRequest(req({ ...json, host: "localhost:4000", origin: origin }), "POST", undefined, undefined);
            assert.equal(refused && refused.status, 403, origin);
            assert.equal(refused && refused.reachedAs, name, "the name alone, as --allowed-host takes it: " + origin);
            assert.equal(refused && refused.error, pageError(name), origin);
        });

        const long = new Array(201).join("a") + ".example";
        const cut = _refuseRequest(req({ ...json, origin: "http://" + long }), "POST", undefined, undefined);
        assert.equal(cut && cut.reachedAs, new Array(98).join("a") + "...", "cut short, as a refused host is");
    });

    it("takes JSON from a page reached by a name the run allows, though the forwarder that served it sent the POST on to this machine", () => {
        // A forwarder that passes each request on as sent to localhost, while its page's origin names it
        const forwarded = { ...json, host: "localhost:4000", origin: "https://box-4000.app.github.dev" };
        assert.isNull(_refuseRequest(req(forwarded), "POST", undefined, [ ".app.github.dev" ]), "a domain the run allows");
        assert.isNull(_refuseRequest(req(forwarded), "POST", undefined, [ "box-4000.app.github.dev" ]), "a name the run allows");
        assert.equal(_refuseRequest(req(forwarded), "POST", undefined, [ ".example.com" ]).status, 403, "another name allowed is not this one");
        assert.equal(_refuseRequest(req({ ...forwarded, origin: "http://localhost:4001" }), "POST", undefined, [ ".app.github.dev" ]).status, 403,
            "a page of this machine's on another port is still not this server's");
    });
});
