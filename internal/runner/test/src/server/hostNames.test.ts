/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as net from "net";
import * as os from "os";
import { assert } from "@nevware21/tripwire";
import { _isOwnHost, _resolverDomains, hostNameOf, isAllowedHost, normalizeHostName, parseAllowedHost } from "../../../src/server/hostNames";

/**
 * The host names a run allows the interactive page to be reached by besides the machine's own
 * (--allowed-host, allowedHosts): how an entry is read, and which names it allows.
 */
describe("server hostNames", () => {
    it("reads a host name in lower case, without a fully qualified one's trailing dot", () => {
        assert.equal(normalizeHostName("Box.Example.COM."), "box.example.com");
        assert.equal(normalizeHostName(undefined), "");
    });

    it("keeps a name, or a domain with a leading dot, and refuses what is not one", () => {
        assert.deepEqual(parseAllowedHost(" Tests "), { host: "tests" });
        assert.deepEqual(parseAllowedHost(".App.GitHub.Dev"), { host: ".app.github.dev" });
        assert.deepEqual(parseAllowedHost("my_service-1"), { host: "my_service-1" }, "a container's name");
        [ "", ".", "http://tests", "tests:8080", "*.example.com", "-bad", "bad-", "a..b", "tests/path" ].forEach((value) => {
            assert.includes(parseAllowedHost(value).error, "is not a host name", JSON.stringify(value));
        });
        assert.equal(parseAllowedHost(null).error, "an allowed host is a host name, not null");
        assert.equal(parseAllowedHost([ "tests" ]).error, "an allowed host is a host name, not object");
    });

    it("refuses a top-level domain alone, which would allow every site's names -- never a name of one label", () => {
        [ ".com", ".LOCAL", ".dev." ].forEach((value) => {
            assert.includes(parseAllowedHost(value).error, "is a top-level domain", value);
        });
        assert.deepEqual(parseAllowedHost(".example.com"), { host: ".example.com" });
        assert.deepEqual(parseAllowedHost("tests"), { host: "tests" }, "one host, by a name of one label");
    });

    it("refuses a public suffix of two labels, under which any site registers a name, while a domain in one is taken", () => {
        [ ".co.uk", ".COM.AU", ".co.jp." ].forEach((value) => {
            assert.includes(parseAllowedHost(value).error, "is a public suffix", value);
        });
        assert.deepEqual(parseAllowedHost(".example.co.uk"), { host: ".example.co.uk" });
        assert.deepEqual(parseAllowedHost("co.uk"), { host: "co.uk" }, "one host, by that name");
        assert.deepEqual(parseAllowedHost(".github.io"), { host: ".github.io" }, "a hosting service's domain, whose own DNS answers for every name in it");
    });

    it("reads the host a Host header names: without its port, an IPv6 address without its brackets -- and none from what is no host", () => {
        assert.equal(hostNameOf("Box.Example.com.:4000"), "box.example.com");
        assert.equal(hostNameOf("127.0.0.1"), "127.0.0.1");
        assert.equal(hostNameOf("[::1]:3000"), "::1");
        assert.equal(hostNameOf("[fe80::1]"), "fe80::1");
        assert.equal(hostNameOf(" tests "), "tests");
        [ "", ":4000", "[]", "[]:1", "[::1]x", "[::1]:x", "a:b:c", "a b", undefined ].forEach((header) => {
            assert.equal(hostNameOf(header), "", JSON.stringify(header));
        });

        // A browser writes any other script's name as punycode; these are a crafted request's bytes
        [ 0x7f, 0x80, 0x9b, 0xe9 ].forEach((code) => {
            assert.equal(hostNameOf("caf" + String.fromCharCode(code) + ".example:4000"), "", "character " + code);
        });
        assert.equal(hostNameOf("xn--caf-dma.example:4000"), "xn--caf-dma.example", "punycode is a name");
    });

    it("allows a listed name, and every name in a listed domain -- never one that only ends the same", () => {
        const allowed = [ "tests", ".app.github.dev" ];
        assert.isTrue(isAllowedHost("tests", allowed));
        assert.isTrue(isAllowedHost("app.github.dev", allowed));
        assert.isTrue(isAllowedHost("a.b.app.github.dev", allowed));
        assert.isFalse(isAllowedHost("notapp.github.dev", allowed));
        assert.isFalse(isAllowedHost("tests.example", allowed));
        assert.isFalse(isAllowedHost("", allowed));
        assert.isFalse(isAllowedHost("tests", undefined));
    });

    describe("_isOwnHost", () => {
        const machine = { hostname: "Box.corp.example.com", domains: [ "lan.example", "Search.Example." ] };
        const own = (host: string, allowed?: string[], bind?: string) => _isOwnHost(host, bind, allowed, machine);

        it("takes loopback, an address, and a request that names no host", () => {
            [ "localhost:3000", "a.localhost", "LOCALHOST.", "127.0.0.1:8080", "192.168.1.5", "[::1]:3000", "[fe80::1]" ].forEach((host) => {
                assert.isTrue(own(host), host);
            });
            assert.isTrue(_isOwnHost(undefined, undefined, undefined, machine), "no Host header at all: an HTTP/1.0 client, which no browser is");
        });

        it("refuses a Host header that is no host, which no browser sends", () => {
            [ "", ":4000", "[]", "[]:1", "[::1]x", "box:4000:1", "box x" ].forEach((host) => {
                assert.isFalse(own(host), JSON.stringify(host));
            });
        });

        it("takes the machine's own names: short, in full, with a local suffix and in each domain it is in", () => {
            [ "box", "box.corp.example.com", "BOX.LOCAL.", "box.lan", "box.home.arpa", "box.internal", "box.lan.example:80", "box.search.example" ].forEach((host) => {
                assert.isTrue(own(host), host);
            });
        });

        it("refuses any other name, the machine's in front of another domain included", () => {
            [ "box.attacker.example", "attacker.example", "corp.example.com", "boxx.local", "box.local.attacker.example", "lan.example" ].forEach((host) => {
                assert.isFalse(own(host), host);
            });
        });

        it("takes the address the server was bound to, and the names the run allows", () => {
            assert.isTrue(own("devbox:4000", undefined, "devbox"));
            assert.isTrue(own("tests:8080", [ "tests" ]));
            assert.isTrue(own("x.app.github.dev", [ ".app.github.dev" ]));
            assert.isTrue(own("app.github.dev", [ ".app.github.dev" ]), "the domain itself");
            assert.isFalse(own("app.github.dev.attacker.example", [ ".app.github.dev" ]));
            assert.isFalse(own("tests.attacker.example", [ "tests" ]));
        });

        it("takes this machine's own names, read from the machine itself when a test gives no others", function () {
            const hostname = os.hostname();
            const short = hostname.split(".")[0];
            if (!short || net.isIP(hostname)) {
                // A machine named by an address alone has no name of its own to be reached by
                this.skip();
            }

            assert.isTrue(_isOwnHost(hostname + ":4000", undefined), hostname);
            assert.isTrue(_isOwnHost(short, undefined), short);
            assert.isTrue(_isOwnHost(short + ".local", undefined), short + ".local");
            assert.isTrue(_isOwnHost(short.toUpperCase() + ".lan.", undefined), "in any case, fully qualified");
            assert.isFalse(_isOwnHost(short + ".attacker.example", undefined));
            assert.isFalse(_isOwnHost("rebound.attacker.example", undefined));
        });

        it("reads the domains a resolver configuration appends: its domain and search lines", () => {
            assert.deepEqual(_resolverDomains("# a comment\nnameserver 1.1.1.1\nsearch a.example b.example\ndomain c.example\r\nsearch .\n#search d.example\n"),
                [ "a.example", "b.example", "c.example" ]);
            assert.deepEqual(_resolverDomains(""), []);
        });
    });
});
