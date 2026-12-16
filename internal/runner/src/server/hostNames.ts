/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as net from "net";
import * as os from "os";
import {
    arrForEach, arrIndexOf, arrSlice, arrSome, asString, isString, strEndsWith, strIndexOf, strLower, strSplit, strSubstring, strTrim
} from "@nevware21/ts-utils";

// A host name's labels: letters, digits, "-" and "_" (as container and service names have), neither
// starting nor ending with "-"
const _HOST_NAME = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*$/;

// The domains of two labels that are registries all the same: anyone may register a name directly
// under one and run that name's DNS, so a domain entry naming one would allow every such site, as
// ".com" would. The common ones -- the full list is publicsuffix.org's; a hosting or tunnelling
// service's domain (`.github.io`) is not one of these, as its own DNS answers for every name in it.
const _PUBLIC_SUFFIXES = [
    "co.uk", "org.uk", "me.uk", "ltd.uk", "plc.uk", "net.uk", "ac.uk", "gov.uk", "nhs.uk", "sch.uk",
    "com.au", "net.au", "org.au", "edu.au", "gov.au", "id.au", "co.nz", "net.nz", "org.nz", "govt.nz",
    "co.jp", "ne.jp", "or.jp", "ac.jp", "go.jp", "co.kr", "or.kr", "co.in", "net.in", "org.in", "ac.in",
    "com.cn", "net.cn", "org.cn", "com.hk", "com.tw", "com.sg", "com.my", "co.id", "co.th", "com.ph",
    "com.br", "net.br", "org.br", "com.mx", "com.ar", "com.co", "com.pe", "com.ve", "co.za", "com.ng",
    "com.eg", "com.tr", "com.ua", "com.pl", "co.il", "com.sa", "com.pk", "com.bd", "co.ke"
];

/** `name` lower case, without the trailing dot of a fully qualified one. */
export function normalizeHostName(name: any): string {
    const text = strLower(asString(name || ""));

    return strEndsWith(text, ".") ? strSubstring(text, 0, text.length - 1) : text;
}

/**
 * An `--allowed-host` (or `allowedHosts`) entry as it is kept: a host name the interactive page may
 * also be reached by -- `tests`, `box.example.com` -- or, with a leading dot, a domain and every name
 * in it -- `.app.github.dev`, never a top-level one such as `.com`. Case and a trailing dot are
 * ignored; a port, a scheme, a path or a wildcard is no part of one.
 */
export function parseAllowedHost(value: any): { host?: string, error?: string } {
    if (!isString(value)) {
        return { error: "an allowed host is a host name, not " + (value === null ? "null" : typeof value) };
    }

    const host = normalizeHostName(strTrim(value));
    const isDomain = host.charAt(0) === ".";
    const name = isDomain ? strSubstring(host, 1) : host;
    if (!name || !_HOST_NAME.test(name)) {
        return {
            error: "\"" + value + "\" is not a host name (expected a name such as tests or box.example.com, or .example.com for a domain " +
                "and every name in it)"
        };
    }

    if (isDomain && strIndexOf(name, ".") === -1) {
        // ".com" would allow every name under a top-level domain -- any site's -- and ".local" every
        // device's on the network
        return {
            error: "\"" + value + "\" is a top-level domain, which would allow every name in it (expected a domain of your own, such as " +
                ".example.com, or the host's own name)"
        };
    }

    if (isDomain && arrIndexOf(_PUBLIC_SUFFIXES, name) !== -1) {
        return {
            error: "\"" + value + "\" is a public suffix, in which any site may hold a name, so it would allow every one of them (expected " +
                "a domain of your own, such as .example.co.uk, or the host's own name)"
        };
    }

    return { host: host };
}

/**
 * Whether host `name` is one of `allowed` (entries from {@link parseAllowedHost}): the same name, or
 * a name in a domain listed with a leading dot -- `.example.com` allows `example.com` and
 * `box.example.com`, never `badexample.com`.
 */
export function isAllowedHost(name: string, allowed: string[] | undefined): boolean {
    return !!name && arrSome(allowed || [], (entry: string) => {
        return entry.charAt(0) === "." ? (name === strSubstring(entry, 1) || strEndsWith(name, entry)) : name === entry;
    });
}

// The suffixes a machine's own name is reached by on a local network, which no public site can hold
const _LOCAL_SUFFIXES = [ "local", "lan", "home", "home.arpa", "internal", "localdomain" ];

/** The machine's names, as the Host check reads them: its host name and the DNS domains it is in. */
export interface IMachineNames {
    hostname: string;
    domains: string[];
}

/** The domains a resolver configuration (/etc/resolv.conf) appends to a short name: its `domain` and `search` lines. */
export function _resolverDomains(text: string): string[] {
    const domains: string[] = [];
    arrForEach(strSplit(text || "", /\r?\n/), (line) => {
        const words = strSplit(strTrim(line), /\s+/);
        if (words[0] === "domain" || words[0] === "search") {
            arrForEach(arrSlice(words, 1), (word) => {
                if (word && word !== ".") {
                    domains.push(word);
                }
            });
        }
    });

    return domains;
}

/**
 * This machine's names: its host name, and the DNS domains it is in -- the Windows domain the user
 * signed in to, and the domains of /etc/resolv.conf.
 */
function _machineNames(): IMachineNames {
    const domains: string[] = [];
    if (process.env.USERDNSDOMAIN) {
        domains.push(process.env.USERDNSDOMAIN);
    }

    if (process.platform !== "win32") {
        try {
            // eslint-disable-next-line security/detect-non-literal-fs-filename
            arrForEach(_resolverDomains(fs.readFileSync("/etc/resolv.conf", "utf8")), (domain) => {
                domains.push(domain);
            });
        } catch (e) {
            // No resolver configuration: no domains of its own
        }
    }

    return { hostname: os.hostname(), domains: domains };
}

// This machine's own names (see _ownNames), read once: every request the server answers is checked
// against them, and its host name and DNS domains do not change while a run does
let _thisMachine: string[] | null = null;

function _thisMachinesNames(): string[] {
    if (!_thisMachine) {
        _thisMachine = _ownNames(_machineNames());
    }

    return _thisMachine;
}

/**
 * The names a machine answers to by its own name: its host name, in full and short, and the short name
 * with each local suffix (`box.local`, `box.lan`) and in each DNS domain the machine is in
 * (`box.corp.example.com`) -- the one its host name carries, and the others it has. Each domain is the
 * machine's own, so no other site's page can be reached by a name made from one.
 */
function _ownNames(machine: IMachineNames): string[] {
    const host = normalizeHostName(machine.hostname);
    const dot = strIndexOf(host, ".");
    const short = dot !== -1 ? strSubstring(host, 0, dot) : host;
    const suffixes = arrSlice(_LOCAL_SUFFIXES);
    if (dot !== -1) {
        suffixes.push(strSubstring(host, dot + 1));
    }

    arrForEach(machine.domains || [], (domain) => {
        suffixes.push(normalizeHostName(domain));
    });

    const names: string[] = [];
    if (short) {
        names.push(host, short);
        arrForEach(suffixes, (suffix) => {
            names.push(short + "." + suffix);
        });
    }

    return names;
}

/**
 * The host a request's Host header names, as the Host check reads it: lower case, without its port, and
 * an IPv6 address without its brackets -- or "" for a header that is no host at all (`:4000`, `[]`,
 * `[::1]x`, or a name holding anything but printable ASCII), which no browser sends: it writes a name
 * of any other script as punycode.
 */
export function hostNameOf(hostHeader: any): string {
    const text = strTrim(asString(hostHeader || ""));
    let host: string;
    let rest: string;
    if (text.charAt(0) === "[") {
        // An IPv6 address, in brackets
        const close = strIndexOf(text, "]");
        if (close === -1) {
            return "";
        }

        host = strSubstring(text, 1, close);
        rest = strSubstring(text, close + 1);
    } else {
        const colon = strIndexOf(text, ":");
        host = colon === -1 ? text : strSubstring(text, 0, colon);
        rest = colon === -1 ? "" : strSubstring(text, colon);
    }

    // After the host, a port or nothing; and the host itself holds printable ASCII alone, and no bracket
    if (!host || (rest && !/^:\d*$/.test(rest)) || /[^\x21-\x7e]|[[\]]/.test(host)) {
        return "";
    }

    return normalizeHostName(host);
}

/**
 * Whether a request's Host header names this machine as a page this server served does: a loopback
 * name, an IP address, the name the server was bound to, one of the machine's own names (see
 * _ownNames), or one the run allows besides (its --allowed-host entries, see {@link isAllowedHost}).
 * Any other name is one pointed at this machine by a page that is not the runner's (DNS rebinding): to
 * its browser that page's origin is its own, so its Origin and Host agree -- and `box.attacker.example`
 * is no name of the machine `box`. An IP address is no such name: no other site's page has one for its
 * own. A request with no Host header at all (an HTTP/1.0 client, which no browser is) names nothing to
 * check; one whose header is no host is refused.
 *
 * @param machine - The machine's names, the ones it has unless a test gives others.
 */
export function _isOwnHost(hostHeader: any, bindAddress: string | undefined, allowedHosts?: string[], machine?: IMachineNames): boolean {
    if (hostHeader === undefined || hostHeader === null) {
        return true;
    }

    const name = hostNameOf(hostHeader);

    return !!name && (!!net.isIP(name) || name === "localhost" || strEndsWith(name, ".localhost") ||
        name === normalizeHostName(bindAddress || "") ||
        isAllowedHost(name, allowedHosts) ||
        arrIndexOf(machine ? _ownNames(machine) : _thisMachinesNames(), name) !== -1);
}
