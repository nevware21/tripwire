/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as http from "http";
import * as net from "net";
import * as os from "os";
import * as path from "path";
import { replaceAnsi } from "@nevware21/chromacon";
import { assert } from "@nevware21/tripwire";
import { _failRequest, _startServer } from "../../../src/server/server";
import { _readDirEntries } from "../../../src/server/handlers/fs";
import { _reportResultApiHandler } from "../../../src/server/handlers/api/reportResult";
import { IServer } from "../../../src/interfaces/IServer";

interface IResponse {
    status: number;
    headers: http.IncomingHttpHeaders;
    body: string;
}

/**
 * Sends one request to the server and collects the whole response. The path is sent exactly as given,
 * so encoded traversal attempts reach the server undecoded.
 *
 * @param headers - Headers besides the ones sent: a `host` names the server as another name would.
 */
function send(server: IServer, method: string, reqPath: string, agent?: http.Agent, headers?: { [name: string]: string }): Promise<IResponse> {
    const target = new URL(server.url);

    return new Promise((resolve, reject) => {
        const req = http.request({
            host: target.hostname,
            port: target.port,
            method: method,
            path: reqPath,
            agent: agent || false,
            // Anything but a GET is sent as the runner's own page sends it -- JSON -- so what is checked is
            // the route's own answer: a POST of anything else is refused before any route (see post())
            headers: Object.assign(method !== "GET" ? { "content-type": "application/json" } : {}, headers || {})
        }, (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
            res.on("error", reject);
        });

        req.on("error", reject);
        req.end();
    });
}

/**
 * Sends a POST of `body` -- as JSON unless `headers` say otherwise -- and collects the whole response. One
 * not answered within 5s fails, saying so, rather than leaving a test to its timeout.
 */
function post(server: IServer, reqPath: string, body: string, headers?: { [name: string]: string }): Promise<IResponse> {
    const target = new URL(server.url);

    return new Promise((resolve, reject) => {
        const req = http.request({
            host: target.hostname,
            port: target.port,
            method: "POST",
            path: reqPath,
            agent: false,
            headers: Object.assign({ "content-type": "application/json" }, headers || {})
        }, (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
            res.on("error", reject);
        });

        req.setTimeout(5000, () => req.destroy(new Error("no answer to the POST of " + reqPath + " within 5s")));
        req.on("error", reject);
        req.end(body);
    });
}

function makeContext(overrides?: any): any {
    const logged: string[] = [];

    return Object.assign({
        logged: logged,
        logMsg: (msg: any) => {
            logged.push(replaceAnsi(String(msg), ""));
        },
        getApiHandler: (): any => undefined,
        getAsset: (): any => undefined,
        onComplete: () => {}
    }, overrides || {});
}

/**
 * The runner's HTTP server, started for real on loopback: request routing, every built-in handler, the
 * filesystem fallback with its containment check, failure handling and shutdown.
 */
describe("server", function () {
    this.timeout(30000);

    let fsRoot: string;

    before(() => {
        fsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-server-"));
        fs.writeFileSync(path.join(fsRoot, "hello.txt"), "hello world", "utf8");
        fs.writeFileSync(path.join(fsRoot, "README.md"), "# readme", "utf8");
        fs.writeFileSync(path.join(fsRoot, "data.bin"), "bin", "utf8");
        fs.mkdirSync(path.join(fsRoot, "sub"));
        fs.writeFileSync(path.join(fsRoot, "sub", "nested.json"), "{\"a\":1}", "utf8");
        fs.mkdirSync(path.join(fsRoot, "empty"));
    });

    after(() => {
        fs.rmSync(fsRoot, { recursive: true, force: true });
    });

    async function withServer(context: any, fn: (server: IServer) => Promise<void>): Promise<void> {
        const server = await _startServer(context);
        try {
            await fn(server);
        } finally {
            await server.stop();
        }
    }

    describe("lifecycle", () => {
        it("listens on loopback, reports its url and port, and stops", async () => {
            const context = makeContext({ fsRoot });
            const server = await _startServer(context);

            assert.isTrue(server.isRunning);
            assert.isTrue(server.port > 0);
            assert.equal(server.url, "http://127.0.0.1:" + server.port + "/");
            assert.includes(context.logged.join("\n"), "Server URL: " + server.url);

            await server.stop();
            assert.isFalse(server.isRunning);
            assert.isUndefined(server.stop(), "stopping again has nothing left to close");
        });

        it("does not wait for a client that keeps its connection open", async () => {
            const agent = new http.Agent({ keepAlive: true });
            const server = await _startServer(makeContext({ fsRoot }));

            try {
                const res = await send(server, "GET", "/api/status", agent);
                assert.equal(res.status, 200);

                const started = Date.now();
                await server.stop();
                assert.isTrue(Date.now() - started < 4000, "the kept-alive socket is destroyed rather than waited for");
            } finally {
                agent.destroy();
            }
        });

        it("rejects when it cannot listen on the requested address", async () => {
            const context = makeContext({ fsRoot, bindAddress: "999.999.999.999" });

            let failure: any = null;
            try {
                await _startServer(context);
            } catch (e) {
                failure = e;
            }

            assert.isNotNull(failure);
            assert.ok(failure instanceof Error);
            assert.includes(context.logged.join("\n"), "Error in browser runner server: ");
        });

        it("sends every response uncached and embeddable by the same origin", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                const res = await send(server, "GET", "/hello.txt");

                assert.equal(res.headers["cache-control"], "no-store");
                assert.equal(res.headers["cross-origin-resource-policy"], "same-origin");
            });
        });
    });

    describe("root", () => {
        it("lists the served folder with the built-in shortcuts", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                const res = await send(server, "GET", "/");

                assert.equal(res.status, 200);
                assert.equal(res.headers["content-type"], "text/html; charset=utf-8");
                assert.includes(res.body, "Index of /");
                assert.includes(res.body, "[FILE] hello.txt");
                assert.includes(res.body, "[DIR]  sub");
                assert.includes(res.body, "href=\"/__tripwire__/browser\"");
                assert.includes(res.body, "href=\"/__tripwire__/worker\"");
                assert.includes(res.body, "href=\"/status\">Status</a>");
                assert.isFalse(res.body.indexOf("well-known") !== -1, "hidden actions are not listed");
                assert.isFalse(res.body.indexOf("href=\"/api\"") !== -1, "the api is not a page to visit");
                assert.isFalse(res.body.indexOf("/__tripwire__/help") !== -1, "nor a help page the context has none of");
            });
        });

        it("links to the help page when the context has one, and serves it", async () => {
            const context = makeContext({ fsRoot, getHelpPageHtml: () => "<help page>" });

            await withServer(context, async (server) => {
                assert.includes((await send(server, "GET", "/")).body, "<li><a href=\"/__tripwire__/help\">Help</a> <span class=\"fs-shortcut-desc\">");

                const res = await send(server, "GET", "/__tripwire__/help");
                assert.equal(res.status, 200);
                assert.equal(res.headers["content-type"], "text/html; charset=utf-8");
                assert.equal(res.body, "<help page>");
                assert.equal(res.headers["cache-control"], "no-store", "never cached, as it is drawn in the latest Appearance choices");
                assert.equal((await send(server, "POST", "/__tripwire__/help")).status, 404, "a page to read, not to post to");
                assert.equal((await send(server, "GET", "/__tripwire__/help/more")).status, 404);
            });

            await withServer(makeContext({ fsRoot }), async (server) => {
                assert.equal((await send(server, "GET", "/__tripwire__/help")).status, 404, "and has none without one");
            });
        });

        it("answers a help page that fails to draw with 500, and keeps serving", async () => {
            const context = makeContext({
                fsRoot,
                getHelpPageHtml: () => {
                    throw new Error("no help");
                }
            });

            await withServer(context, async (server) => {
                assert.equal((await send(server, "GET", "/__tripwire__/help")).status, 500);
                assert.equal((await send(server, "GET", "/hello.txt")).body, "hello world");
            });
        });

        it("ignores the query string and uses the context's own listing page when it has one", async () => {
            let call: any[] = null;
            const context = makeContext({
                fsRoot,
                browserStyle: "slate",
                getFsListingHtml: (...args: any[]) => {
                    call = args;
                    return "<custom listing>";
                }
            });

            await withServer(context, async (server) => {
                const res = await send(server, "GET", "/?view=1");

                assert.equal(res.body, "<custom listing>");
                assert.equal(call[0], "slate");
                assert.equal(call[1], "");
                assert.isTrue(call[2].some((e: any) => e.name === "hello.txt" && !e.isDir));
                assert.includes(call[3], "fs-shortcuts");
            });
        });

        it("answers anything but a GET of / with 404", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                assert.equal((await send(server, "POST", "/")).status, 404);
            });
        });

        it("reports a folder it cannot read", async () => {
            await withServer(makeContext({ fsRoot: path.join(fsRoot, "does-not-exist") }), async (server) => {
                const res = await send(server, "GET", "/");

                assert.equal(res.status, 500);
                assert.equal(res.body, "Internal Server Error");
            });
        });

        it("escapes action descriptions and links in the shortcut list", async () => {
            const context = makeContext({
                fsRoot,
                getServerActions: () => [ {
                    name: "tools",
                    handler: (request: any) => {
                        request.res.end("tools");
                    },
                    description: "<b>dangerous</b> & \"quoted\"",
                    href: "/tools?a=1&b=\"2\""
                } ]
            });

            await withServer(context, async (server) => {
                const res = await send(server, "GET", "/");

                assert.includes(res.body, "&lt;b&gt;dangerous&lt;/b&gt; &amp; &quot;quoted&quot;");
                assert.includes(res.body, "href=\"/tools?a=1&amp;b=&quot;2&quot;\">Tools</a>");
            });
        });
    });

    describe("status", () => {
        it("describes itself with examples when no code is given", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                const res = await send(server, "GET", "/status");

                assert.equal(res.status, 200);
                assert.includes(res.body, "<h1>Status Endpoint</h1>");
                assert.includes(res.body, "/status/404</a> — 404: Not Found");
                assert.includes(res.body, "/status/404,500</a> — 404: Not Found or 500: Internal Server Error");
            });
        });

        it("answers with the requested status and its reason phrase", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                const res = await send(server, "GET", "/status/418");

                assert.equal(res.status, 418);
                assert.equal(res.body, http.STATUS_CODES[418]);
                assert.equal(res.headers["content-type"], "text/plain; charset=utf-8");
            });
        });

        it("picks one of several comma separated codes", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                const seen = new Set<number>();
                for (let lp = 0; lp < 12; lp++) {
                    seen.add((await send(server, "GET", "/status/201,202")).status);
                }

                seen.forEach((code) => assert.isTrue(code === 201 || code === 202, "only a requested code is used"));
            });
        });

        it("rejects codes that are malformed, out of range or not standard", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                assert.equal((await send(server, "GET", "/status/abc")).body, "Invalid status code: abc");
                assert.equal((await send(server, "GET", "/status/99")).body, "Invalid status code: 99");
                assert.equal((await send(server, "GET", "/status/404.5")).body, "Invalid status code: 404.5");
                assert.equal((await send(server, "GET", "/status/404,")).body, "Invalid status code: ");

                const unsupported = await send(server, "GET", "/status/599");
                assert.equal(unsupported.status, 400);
                assert.equal(unsupported.body, "Unsupported status code: 599");
            });
        });

        it("only answers GET", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                assert.equal((await send(server, "POST", "/status/200")).status, 404);
            });
        });
    });

    describe("well-known", () => {
        it("answers Chrome's DevTools project probe with an empty project", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                const res = await send(server, "GET", "/.well-known/appspecific/com.chrome.devtools.json");

                assert.equal(res.status, 200);
                assert.equal(res.body, "{}");
                assert.equal(res.headers["content-type"], "application/json; charset=utf-8");
            });
        });

        it("answers anything else with 404", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                assert.equal((await send(server, "GET", "/.well-known/other.json")).status, 404);
                assert.equal((await send(server, "POST", "/.well-known/appspecific/com.chrome.devtools.json")).status, 404);
            });
        });
    });

    describe("api", () => {
        it("reports that it is running", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                const res = await send(server, "GET", "/api/status");

                assert.equal(res.status, 200);
                assert.deepEqual(JSON.parse(res.body), { status: "running" });
            });
        });

        it("hands any other api url to the context's handler for it, with the parsed query", async () => {
            let seen: any = null;
            const context = makeContext({
                fsRoot,
                getApiHandler: (apiUrl: string) => apiUrl === "/echo" ? (request: any) => {
                    seen = { url: apiUrl, query: request.query, method: request.method };
                    request.res.end("echoed");
                } : undefined
            });

            await withServer(context, async (server) => {
                const res = await send(server, "GET", "/api/echo?name=a%20b&flag&=ignored");

                assert.equal(res.body, "echoed");
                assert.deepEqual(seen.query, { name: "a b", flag: "" }, "a pair without a key is dropped");
                assert.deepEqual(seen.method, { name: "GET", isGet: true, isPost: false });
                assert.equal((await send(server, "GET", "/api/unknown")).status, 404);
            });
        });

        it("takes a run's result only from the runner's own page, refusing any other POST before a handler reads it", async () => {
            const results: any[] = [];
            const context = makeContext({
                fsRoot,
                getApiHandler: (apiUrl: string) => apiUrl === "/result" ? _reportResultApiHandler : undefined,
                onComplete: (result: any) => results.push(result)
            });

            await withServer(context, async (server) => {
                const host = new URL(server.url).host;
                const port = new URL(server.url).port;
                const result = JSON.stringify({ summary: { total: 1 } });

                assert.equal((await post(server, "/api/result", result, { "content-type": "text/plain" })).status, 415, "a text body, which another site's page can send without asking first");
                assert.equal((await post(server, "/api/result", result, { origin: "https://example.com" })).status, 403, "from a page another site served");
                const rebound = await post(server, "/api/result", result, { host: "rebound.example.com:" + port, origin: "http://rebound.example.com:" + port });
                assert.equal(rebound.status, 403, "to a name that is not this machine's: another site's page, pointed at it");
                assert.includes(JSON.parse(rebound.body).error, "add that name with --allowed-host");
                assert.equal((await post(server, "/api/log", "{}", { host: "rebound.example.com:" + port })).status, 403);
                assert.equal((await post(server, "/api/log", "{}", { host: "rebound.example.com:" + port + ":1" })).status, 403, "no host at all");
                assert.deepEqual(results, [], "no result was taken");

                const refusals = context.logged.filter((line: string) => line.indexOf("Refused ") === 0);
                assert.deepEqual(refusals, [
                    "Refused POST /api/result: only the runner's own page may send to this server: this came from a page reached as example.com" +
                        ", which is not the name it was sent to -- add that name with --allowed-host",
                    "Refused POST /api/result: this server answers only to this machine's own names: it was reached as rebound.example.com" +
                        ", which is not one -- add that name with --allowed-host",
                    "Refused POST /api/log: this server answers only to this machine's own names: it was reached as \"rebound.example.com:" + port + ":1\"" +
                        ", which is not one -- add that name with --allowed-host"
                ], "the name to allow, said once -- the page's or the request's -- and what is no name as it came, quoted");

                assert.equal((await post(server, "/api/result", result, { origin: "http://" + host })).status, 202);
                assert.deepEqual(results, [ { summary: { total: 1 } } ]);
            });
        });

        it("answers no request sent to a name that is not this machine's -- another site's page pointed at it -- saying which name to allow", async () => {
            const context = makeContext({ fsRoot });

            await withServer(context, async (server) => {
                const port = new URL(server.url).port;
                const as = (host: string) => ({ host: host + ":" + port });
                // The name alone, without the port, as --allowed-host takes it
                const error = (host: string) => "this server answers only to this machine's own names: it was reached as " + host +
                    ", which is not one -- add that name with --allowed-host";

                const file = await send(server, "GET", "/hello.txt", undefined, as("rebound.example.com"));
                assert.equal(file.status, 403, "not even a file of the project's, which the page would otherwise read as its own");
                assert.equal(file.headers["content-type"], "text/plain; charset=utf-8", "said as a browser shows it");
                assert.equal(file.body, error("rebound.example.com"));
                for (const reqPath of [ "/", "/sub/", "/api/status", "/status/200", "/__tripwire__/help", "/.well-known/appspecific/com.chrome.devtools.json" ]) {
                    assert.equal((await send(server, "GET", reqPath, undefined, as("rebound.example.com"))).status, 403, reqPath);
                }
                assert.equal((await send(server, "HEAD", "/hello.txt", undefined, as("rebound.example.com"))).status, 403, "whatever the method");

                await send(server, "GET", "/", undefined, as("other.example.com"));
                await send(server, "GET", "/", undefined, as("Other.Example.com"));
                assert.deepEqual(context.logged.filter((line: string) => line.indexOf("Refused ") === 0), [
                    "Refused GET /hello.txt: " + error("rebound.example.com"),
                    "Refused GET /: " + error("other.example.com")
                ], "each name to allow said once, in whatever case it came");

                assert.equal((await send(server, "GET", "/hello.txt", undefined, as("localhost"))).body, "hello world", "this machine's own names are answered");
                assert.equal((await send(server, "GET", "/hello.txt", undefined, as("127.0.0.1"))).body, "hello world");
            });
        });

        it("answers a request sent to this machine by its own name, read from the machine", async function () {
            const context = makeContext({ fsRoot });
            const hostname = os.hostname();
            const short = hostname.split(".")[0];
            if (!short || net.isIP(hostname)) {
                // A machine named by an address alone has no name of its own to be reached by
                this.skip();
            }

            await withServer(context, async (server) => {
                const port = new URL(server.url).port;

                assert.equal((await send(server, "GET", "/hello.txt", undefined, { host: hostname + ":" + port })).body, "hello world", hostname);
                assert.equal((await send(server, "GET", "/hello.txt", undefined, { host: short + ":" + port })).body, "hello world", short);
                assert.equal((await send(server, "GET", "/hello.txt", undefined, { host: short + ".local:" + port })).body, "hello world", "on the local network");
                assert.equal((await send(server, "GET", "/hello.txt", undefined, { host: short + ".attacker.example:" + port })).status, 403, "the name in front of another's domain");
                assert.deepEqual(context.logged.filter((line: string) => line.indexOf("Refused ") === 0), [
                    "Refused GET /hello.txt: this server answers only to this machine's own names: it was reached as " + short.toLowerCase() +
                        ".attacker.example, which is not one -- add that name with --allowed-host"
                ]);
            });
        });

        it("says the first few names refused, and then that further ones are not shown", async () => {
            const context = makeContext({ fsRoot });

            await withServer(context, async (server) => {
                for (let lp = 1; lp <= 8; lp++) {
                    assert.equal((await send(server, "GET", "/", undefined, { host: "a" + lp + ".attacker.example" })).status, 403);
                    assert.equal((await send(server, "GET", "/", undefined, { host: "a" + lp + ".attacker.example" })).status, 403, "the same again says nothing more");
                }

                const refusals = context.logged.filter((line: string) => line.indexOf("Refused ") === 0);
                assert.equal(refusals.length, 6, refusals.join("\n"));
                assert.includes(refusals[4], "reached as a5.attacker.example");
                assert.equal(refusals[5], "Refused requests to further names are not shown");
            });
        });

        it("cuts a long URL and a long name short in what it says of a refused request", async () => {
            const context = makeContext({ fsRoot });

            await withServer(context, async (server) => {
                const longPath = "/" + new Array(301).join("p");
                assert.equal((await send(server, "GET", longPath, undefined, { host: new Array(301).join("n") + ".attacker.example" })).status, 403);

                const refusals = context.logged.filter((line: string) => line.indexOf("Refused ") === 0);
                assert.equal(refusals.length, 1, refusals.join("\n"));
                assert.equal(refusals[0], "Refused GET /" + new Array(97).join("p") + "...: this server answers only to this machine's own names: it was reached as " +
                    new Array(98).join("n") + "..., which is not one -- add that name with --allowed-host");
            });
        });

        it("says a refused request's host in printable characters alone, whatever bytes it came with", async () => {
            const context = makeContext({ fsRoot });

            await withServer(context, async (server) => {
                // Node's HTTP parser lets a header's 0x80 to 0xff through: a C1 control is among them
                assert.equal((await send(server, "GET", "/a", undefined, { host: String.fromCharCode(0x9b) + "31mevil.example" })).status, 403);

                assert.deepEqual(context.logged.filter((line: string) => line.indexOf("Refused ") === 0), [
                    "Refused GET /a: this server answers only to this machine's own names: it was reached as \"?31mevil.example\", which is not one -- add that name with --allowed-host"
                ]);
            });
        });

        it("answers a request sent to a name the run allows", async () => {
            await withServer(makeContext({ fsRoot, allowedHosts: [ "tests", ".app.github.dev" ] }), async (server) => {
                const port = new URL(server.url).port;
                assert.equal((await send(server, "GET", "/hello.txt", undefined, { host: "tests:" + port })).body, "hello world");
                assert.equal((await send(server, "GET", "/hello.txt", undefined, { host: "box-4000.app.github.dev" })).body, "hello world");
                assert.equal((await send(server, "GET", "/hello.txt", undefined, { host: "tests.attacker.example:" + port })).status, 403);
            });
        });

        it("takes a POST sent to a name the run allows", async () => {
            const results: any[] = [];
            const context = makeContext({
                fsRoot,
                allowedHosts: [ "tests" ],
                getApiHandler: (apiUrl: string) => apiUrl === "/result" ? _reportResultApiHandler : undefined,
                onComplete: (result: any) => results.push(result)
            });

            await withServer(context, async (server) => {
                const port = new URL(server.url).port;
                assert.equal((await post(server, "/api/result", "{}", { host: "tests:" + port, origin: "http://tests:" + port })).status, 202);
                assert.equal(results.length, 1);
            });
        });

        it("ends the run with an error for a result far too long to be one, without reading it", async () => {
            const results: any[] = [];
            const context = makeContext({
                fsRoot,
                getApiHandler: (apiUrl: string) => apiUrl === "/result" ? _reportResultApiHandler : undefined,
                onComplete: (result: any) => results.push(result)
            });

            await withServer(context, async (server) => {
                // Declared longer than any result is kept; the server answers before the body arrives
                const res = await post(server, "/api/result", "{}", { "content-length": String(512 * 1024 * 1024 + 1) });
                assert.equal(res.status, 413);
                assert.equal(results.length, 1);
                assert.equal(results[0].error, "the run's result was not kept: it is longer than 512 MB");
                assert.deepEqual(JSON.parse(res.body), { error: "the run's result was not kept: it is longer than 512 MB" }, "and the page is told why");
            });
        });
    });

    describe("runtime assets", () => {
        const assets: { [url: string]: any } = {
            "/runner.js": { contentType: "application/javascript", content: Buffer.from("runner()") },
            "/favicon.ico": { contentType: "image/x-icon", content: Buffer.from("ico") },
            "/runner-client.js.map": { contentType: "application/json", content: Buffer.from("{\"map\":1}") },
            "/src/app.ts": { contentType: "text/x-typescript", content: Buffer.from("export {}") }
        };

        function assetContext(): any {
            return makeContext({ fsRoot, getAsset: (url: string) => assets[url] });
        }

        it("serves the runner's own assets under /__tripwire__/", async () => {
            await withServer(assetContext(), async (server) => {
                const res = await send(server, "GET", "/__tripwire__/runner.js");

                assert.equal(res.status, 200);
                assert.equal(res.headers["content-type"], "application/javascript");
                assert.equal(res.body, "runner()");
                assert.equal((await send(server, "GET", "/__tripwire__/missing.js")).status, 404);
                assert.equal((await send(server, "POST", "/__tripwire__/runner.js")).status, 404);
            });
        });

        it("routes the favicon, the client source maps and /src/ asked for at the top level to the runner's assets", async () => {
            await withServer(assetContext(), async (server) => {
                assert.equal((await send(server, "GET", "/favicon.ico")).body, "ico");
                assert.equal((await send(server, "GET", "/runner-client.js.map")).body, "{\"map\":1}");
                assert.equal((await send(server, "GET", "/__tripwire__/nested/runner-client.js.map")).body, "{\"map\":1}", "a nested path under /__tripwire__/ is reduced to the asset name");
                assert.equal((await send(server, "GET", "/src/app.ts")).body, "export {}");
            });
        });

        it("serves the project's own src folder and files where the runner has no asset of that name", async () => {
            fs.mkdirSync(path.join(fsRoot, "src"), { recursive: true });
            fs.writeFileSync(path.join(fsRoot, "src", "own.ts"), "export const own = 1;", "utf8");
            try {
                await withServer(assetContext(), async (server) => {
                    assert.equal((await send(server, "GET", "/src/app.ts")).body, "export {}", "the runner's own asset first");
                    assert.equal((await send(server, "GET", "/src/own.ts")).body, "export const own = 1;", "then the project's file");

                    const listing = await send(server, "GET", "/src/");
                    assert.equal(listing.status, 200, "and its folder is listed, as the listing's link to it expects");
                    assert.includes(listing.body, "[FILE] own.ts");
                    assert.equal((await send(server, "GET", "/src/missing.ts")).status, 404);
                });
            } finally {
                fs.rmSync(path.join(fsRoot, "src"), { recursive: true, force: true });
            }
        });

        it("does not treat a source map name inside another folder as a runtime asset", async () => {
            await withServer(assetContext(), async (server) => {
                assert.equal((await send(server, "GET", "/some/page/runner-client.js.map")).status, 404, "served from the folder, where it does not exist");
            });
        });

        it("passes a status code list through undecoded, so an encoded space is rejected", async () => {
            await withServer(assetContext(), async (server) => {
                assert.equal((await send(server, "GET", "/status/201,%20202")).body, "Invalid status code: %20202");
            });
        });
    });

    describe("filesystem fallback", () => {
        it("serves a file from the served folder with its content type", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                const text = await send(server, "GET", "/hello.txt");
                const json = await send(server, "GET", "/sub/nested.json");
                const unknown = await send(server, "GET", "/data.bin");

                assert.equal(text.status, 200);
                assert.equal(text.body, "hello world");
                assert.equal(text.headers["content-type"], "text/plain; charset=utf-8");
                assert.equal(json.headers["content-type"], "application/json; charset=utf-8");
                assert.equal(unknown.headers["content-type"], "application/octet-stream");
            });
        });

        it("serves a top-level file whose name is not an action, rather than the root page", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                const res = await send(server, "GET", "/README.md");

                assert.equal(res.status, 200);
                assert.equal(res.body, "# readme");
            });
        });

        it("asks for a folder in the case it was asked for, while finding the server's own actions in any case", async () => {
            const asked: string[] = [];
            fs.mkdirSync(path.join(fsRoot, "Tests"), { recursive: true });
            fs.writeFileSync(path.join(fsRoot, "Tests", "Case.txt"), "case", "utf8");
            try {
                const context = makeContext({
                    fsRoot,
                    getAsset: (url: string): any => {
                        asked.push(url);
                        return undefined;
                    }
                });

                await withServer(context, async (server) => {
                    const res = await send(server, "GET", "/Tests/Case.txt");
                    assert.equal(res.status, 200, "on a case-sensitive file system too");
                    assert.equal(res.body, "case");
                    assert.deepEqual(asked, [ "/Tests/Case.txt" ], "the context's assets are asked by the path as it was asked for");
                    assert.deepEqual(JSON.parse((await send(server, "GET", "/API/status")).body), { status: "running" }, "an action, in any case");
                });
            } finally {
                fs.rmSync(path.join(fsRoot, "Tests"), { recursive: true, force: true });
            }
        });

        it("lists a folder, with file sizes", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                const res = await send(server, "GET", "/sub/");

                assert.equal(res.status, 200);
                assert.includes(res.body, "Index of /sub");
                assert.includes(res.body, "[FILE] nested.json (7 bytes)");
                assert.includes((await send(server, "GET", "/empty/")).body, "Index of /empty");
            });
        });

        it("reports a listing page that fails to render", async () => {
            const context = makeContext({
                fsRoot,
                getFsListingHtml: () => {
                    throw new Error("template broke");
                }
            });

            await withServer(context, async (server) => {
                assert.equal((await send(server, "GET", "/sub/")).status, 500);
            });
        });

        it("prefers the context's generated asset, and honours an explicit refusal to serve the raw file", async () => {
            const context = makeContext({
                fsRoot,
                getAsset: (url: string) => {
                    if (url === "/hello.txt") {
                        return { contentType: "text/x-generated", content: Buffer.from("generated") };
                    }

                    return url === "/sub/nested.json" ? null : undefined;
                }
            });

            await withServer(context, async (server) => {
                const generated = await send(server, "GET", "/hello.txt");
                assert.equal(generated.body, "generated");
                assert.equal(generated.headers["content-type"], "text/x-generated");

                assert.equal((await send(server, "GET", "/sub/nested.json")).status, 404, "null means the raw file is never served");
            });
        });

        it("answers a missing file with 404 and anything but GET with 405", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                assert.equal((await send(server, "GET", "/no-such-file.txt")).status, 404);

                const post = await send(server, "POST", "/hello.txt");
                assert.equal(post.status, 405);
                assert.equal(post.headers.allow, "GET");
            });
        });

        it("refuses paths that escape the served folder, however they are encoded", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                assert.equal((await send(server, "GET", "/..%2f..%2fsecret.txt")).status, 403);
                assert.equal((await send(server, "GET", "/sub/..%5c..%5csecret.txt")).status, 403);
                assert.equal((await send(server, "GET", "/hello%00.txt")).status, 403);
            });
        });

        it("rejects a malformed percent encoding", async () => {
            await withServer(makeContext({ fsRoot }), async (server) => {
                const res = await send(server, "GET", "/sub/%E0%A4%A");

                assert.equal(res.status, 400);
                assert.includes(res.body, "malformed URL encoding");
            });
        });
    });

    describe("custom actions", () => {
        it("adds new actions, replaces built-in ones and ignores incomplete ones", async () => {
            const context = makeContext({
                fsRoot,
                getServerActions: () => [
                    null,
                    { name: "", handler: null },
                    { name: "broken" },
                    { name: "status", handler: (request: any) => request.res.end("replaced status") },
                    { name: "hello", handler: (request: any) => request.res.end("hello " + request.actionUrl) }
                ]
            });

            await withServer(context, async (server) => {
                assert.equal((await send(server, "GET", "/status/500")).body, "replaced status");
                assert.equal((await send(server, "GET", "/hello")).body, "hello /", "a bare action segment gets the root url");
                assert.equal((await send(server, "GET", "/HELLO/world")).body, "hello /world", "actions match case-insensitively");
                assert.equal((await send(server, "GET", "/broken/x")).status, 404, "the incomplete action was never registered");
            });
        });

        it("answers 500 when an action throws or rejects, and logs the failure", async () => {
            const context = makeContext({
                fsRoot,
                getServerActions: () => [
                    {
                        name: "throws",
                        handler: () => {
                            throw new Error("sync failure");
                        }
                    },
                    { name: "rejects", handler: () => Promise.reject(new Error("async failure")) }
                ]
            });

            await withServer(context, async (server) => {
                const thrown = await send(server, "GET", "/throws/x");
                assert.equal(thrown.status, 500);
                assert.equal(thrown.body, "sync failure");

                const rejected = await send(server, "GET", "/rejects/x");
                assert.equal(rejected.status, 500);
                assert.equal(rejected.body, "Internal Server Error");
                assert.includes(context.logged.join("\n"), "Request failed: async failure");
            });
        });

        it("answers 500 when the context's asset lookup rejects", async () => {
            const context = makeContext({ fsRoot, getAsset: () => Promise.reject(new Error("registry failed")) });

            await withServer(context, async (server) => {
                assert.equal((await send(server, "GET", "/hello.txt")).status, 500);
                assert.includes(context.logged.join("\n"), "Request failed: registry failed");
            });
        });
    });

    describe("verbose logging", () => {
        it("logs each request with its status", async () => {
            const context = makeContext({ fsRoot, verbose: true });

            await withServer(context, async (server) => {
                await send(server, "GET", "/hello.txt");
                await send(server, "GET", "/no-such-file.txt");
                await send(server, "GET", "/status/503");
            });

            const log = context.logged.join("\n");
            assert.includes(log, "[http] GET /hello.txt 200");
            assert.includes(log, "[http] GET /no-such-file.txt 404");
            assert.includes(log, "[http] GET /status/503 503");
        });

        it("logs a URL whole, however long", async () => {
            const context = makeContext({ fsRoot, verbose: true });
            const deep = "/" + new Array(151).join("d");

            await withServer(context, async (server) => {
                await send(server, "GET", deep);
            });

            assert.includes(context.logged.join("\n"), "[http] GET " + deep + " 404");
        });

        it("logs a URL in printable characters alone, where the HTTP parser lets another byte through at all", async () => {
            const context = makeContext({ fsRoot, verbose: true });
            const c1 = String.fromCharCode(0x9b);
            let status = 0;

            await withServer(context, async (server) => {
                status = (await send(server, "GET", "/a" + c1 + "b")).status;
            });

            // Node 22's parser refuses such a URL itself (400), and no handler sees it
            const log = context.logged.join("\n");
            assert.equal(log.indexOf(c1), -1, log);
            if (status !== 400) {
                assert.includes(log, "[http] GET /a?b " + status);
            }
        });
    });

    describe("_failRequest", () => {
        function fakeRes(overrides?: any): any {
            return Object.assign({ statusCode: 200, headersSent: false, writableEnded: false, ended: null, end(body: any) {
                this.ended = body;
            } }, overrides || {});
        }

        it("answers 500 and logs the error", () => {
            const context = makeContext();
            const res = fakeRes();

            _failRequest(res, context, new Error("boom"));

            assert.equal(res.statusCode, 500);
            assert.equal(res.ended, "Internal Server Error");
            assert.includes(context.logged[0], "Request failed: boom");
        });

        it("leaves a response that has already started alone", () => {
            const context = makeContext();
            const started = fakeRes({ headersSent: true });
            const ended = fakeRes({ writableEnded: true });

            _failRequest(started, context, "late");
            _failRequest(ended, context, "late");

            assert.equal(started.statusCode, 200);
            assert.equal(ended.statusCode, 200);
            assert.deepEqual(context.logged, []);
        });

        it("never throws while failing, and copes without a logger", () => {
            const res = fakeRes({
                end: () => {
                    throw new Error("socket gone");
                }
            });

            _failRequest(res, null as any, "plain string error");
            _failRequest(fakeRes(), {} as any, "no logger");
        });
    });

    describe("_readDirEntries", () => {
        it("describes each entry, and resolves an empty folder to no entries", async () => {
            const entries = await _readDirEntries(fsRoot);
            const sub = entries.filter((e) => e.name === "sub")[0];
            const hello = entries.filter((e) => e.name === "hello.txt")[0];

            assert.isTrue(sub.isDir);
            assert.isUndefined(sub.size);
            assert.isFalse(hello.isDir);
            assert.equal(hello.size, 11);
            assert.ok(hello.modified instanceof Date);
            assert.deepEqual(await _readDirEntries(path.join(fsRoot, "empty")), []);
        });

        it("rejects for a folder that does not exist", async () => {
            let failure: any = null;
            try {
                await _readDirEntries(path.join(fsRoot, "missing"));
            } catch (e) {
                failure = e;
            }

            assert.equal(failure && failure.code, "ENOENT");
        });
    });
});
