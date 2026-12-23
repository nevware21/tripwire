/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import "../support/textImports";
import * as fs from "fs";
import * as http from "http";
import * as os from "os";
import * as path from "path";
import { createRequire } from "module";
import { replaceAnsi } from "@nevware21/chromacon";
import { assert } from "@nevware21/tripwire";
import { IBrowserWorkerModuleGraph, IGraphBuilders, _runInteractiveBrowserTarget } from "../../../src/execute/browser";
import { invalidateTypeScriptProgramCache, transpileTypeScriptSource } from "../../../src/compile/tsCompile";
import { _startBrowserRunnerSession, IBrowserRunnerSession } from "../../../src/execute/browserRunner";
import { _startInteractiveSession } from "../../../src/execute/execute";
import { _parseArgs } from "../../../src/cli/parseArgs";
import { _isUserError } from "../../../src/internal/userError";
import { IServer } from "../../../src/interfaces/IServer";

interface IResponse {
    status: number;
    headers: http.IncomingHttpHeaders;
    raw: Buffer;
    body: string;
}

function send(server: IServer, method: string, reqPath: string, body?: string, headers?: { [name: string]: string }): Promise<IResponse> {
    const target = new URL(server.url);
    const sent: { [name: string]: any } = body !== undefined ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {};
    Object.keys(headers || {}).forEach((name) => {
        sent[name] = headers[name];
    });

    return new Promise((resolve, reject) => {
        const req = http.request({
            host: target.hostname,
            port: target.port,
            method: method,
            path: reqPath,
            agent: false,
            headers: sent
        }, (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => {
                const raw = Buffer.concat(chunks);
                resolve({ status: res.statusCode, headers: res.headers, raw: raw, body: raw.toString("utf8") });
            });
            res.on("error", reject);
        });

        req.on("error", reject);
        // One not answered fails saying which it was, rather than leaving a test to its own timeout
        req.setTimeout(5000, () => req.destroy(new Error("no answer to " + method + " " + reqPath + " within 5s")));
        req.end(body);
    });
}

function inlineMap(map: any): string {
    return "\n//# sourceMappingURL=data:application/json;base64," + Buffer.from(JSON.stringify(map)).toString("base64");
}

/**
 * The interactive browser and worker runner: a real server on loopback, serving the runner pages, the
 * compiled module graph (bundled or one asset per module), the run payload, and the results the page
 * reports back.
 */
describe("execute browserRunner", function () {
    this.timeout(60000);

    let scratch: string;
    let logs: string[];
    let orgLog: typeof console.log;

    function write(name: string, text: string): string {
        const file = path.join(scratch, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text, "utf8");

        return file;
    }

    // An entry test requiring a helper with a source map, and a vendor file served from disk. Module
    // ids use forward slashes, as the graph builder writes them.
    function makeGraph(): IBrowserWorkerModuleGraph {
        const entry = write("test/a.test.js", "").split(path.sep).join("/");
        const helper = write("src/helper.js", "module.exports = 1;\n").split(path.sep).join("/");
        const vendor = write("node_modules/vendor/index.js", "module.exports = \"vendor\";\n");
        const modules: Record<string, string> = {};
        const moduleUrls: Record<string, string> = {};
        const requires: Record<string, Record<string, string>> = {};

        modules[entry] = "const helper = require(\"../src/helper\");\nexports.a = helper;\n";
        modules[helper] = "module.exports = 1;\n" + inlineMap({ version: 3, sources: [ "helper.ts" ], sourcesContent: [ "export = 1;" ], names: [], mappings: "AAAA" });
        moduleUrls[entry] = "/test/a.test.js";
        moduleUrls[helper] = "/src/helper.js";
        requires[entry] = { "../src/helper": helper };

        return {
            modules: modules,
            entryIds: [ entry ],
            tripwireModuleId: "/__tripwire__/tripwire.js",
            requires: requires,
            coverageOnlyIds: [],
            moduleUrls: moduleUrls,
            rawAssets: { "/node_modules/vendor/index.js": vendor },
            elapsedMs: 1
        };
    }

    function builders(graph: IBrowserWorkerModuleGraph, watch?: boolean): IGraphBuilders & { builds: string[] } {
        const builds: string[] = [];

        return {
            builds: builds,
            resolveEntryFiles: () => graph.entryIds.slice(0),
            buildGraph: (target) => {
                builds.push(target);
                return graph;
            },
            watch: !!watch
        };
    }

    // Runs one session with the console captured, always stopping its server. It is started in the
    // scratch folder, as a project of its own with a node_modules: the Appearance choices it keeps and
    // reads are the test's, never the ones a developer saved running this package interactively
    async function withSession(parsed: any, graphBuilders: IGraphBuilders, fn: (session: IBrowserRunnerSession) => Promise<void>): Promise<void> {
        const orgCwd = process.cwd();
        fs.mkdirSync(path.join(scratch, "node_modules"), { recursive: true });
        let session: IBrowserRunnerSession;
        process.chdir(scratch);
        try {
            session = await _startBrowserRunnerSession(graphBuilders, Object.assign({ bindAddress: "127.0.0.1" }, parsed));
        } finally {
            process.chdir(orgCwd);
        }

        try {
            await fn(session);
        } finally {
            await Promise.resolve(session.server.stop());
            session.dispose();
        }
    }

    beforeEach(() => {
        scratch = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-browser-runner-"));
        logs = [];
        orgLog = console.log;
        console.log = (...args: any[]) => {
            logs.push(replaceAnsi(args.join(" "), ""));
        };
    });

    afterEach(() => {
        console.log = orgLog;
        fs.rmSync(scratch, { recursive: true, force: true });
    });

    describe("_startBrowserRunnerSession", () => {
        it("serves the runner page for each target, isolated from other origins", async () => {
            await withSession({ browserStyle: "slate" }, builders(makeGraph()), async (session) => {
                const home = await send(session.server, "GET", "/");
                const browser = await send(session.server, "GET", "/__tripwire__/browser");
                const worker = await send(session.server, "GET", "/__tripwire__/worker");

                assert.includes(home.body, "<a href=\"/__tripwire__/browser\">Browser</a>", "the home page links to each runner");
                assert.equal(browser.status, 200);
                assert.equal(browser.headers["content-type"], "text/html; charset=utf-8");
                assert.equal(browser.headers["cross-origin-opener-policy"], "same-origin");
                assert.includes(browser.body, "Tripwire Browser Runner");
                assert.includes(browser.body, "style-slate");
                assert.includes(worker.body, "Tripwire Worker Runner");
                assert.includes(logs.join("\n"), "Server URL: " + session.server.url);
            });
        });

        // Starts a session in the scratch project (with a node_modules, so its cache -- and the page's
        // Appearance choices -- are kept in it, and go with it), the way a run in that project would
        // A session of the scratch project (see withSession), with a graph of the plain kind
        function withProjectSession(parsed: any, fn: (session: IBrowserRunnerSession) => Promise<void>): Promise<void> {
            return withSession(parsed, builders(makeGraph()), fn);
        }

        function shellTag(html: string): string {
            return /<div id="appShell"[^>]*>/.exec(html)[0];
        }

        it("opens the runner page as --browser-theme says, drawn on its app shell", async () => {
            await withProjectSession({ browserTheme: { scheme: "dim", zoom: 150 } }, async (session) => {
                const browser = await send(session.server, "GET", "/__tripwire__/browser");

                assert.includes(shellTag(browser.body), "data-default-theme=\"dim\" data-default-zoom=\"150\" data-theme=\"dim\" data-scheme=\"dark\" style=\"--ui-zoom: 1.5\" tabindex=\"-1\">");
            });
        });

        it("keeps the page's Appearance choices for the project, and draws the next page in them", async () => {
            await withProjectSession({ browserTheme: { scheme: "dim", zoom: 150 } }, async (session) => {
                const saved = await send(session.server, "POST", "/api/ui-settings", JSON.stringify({ scheme: "light", vision: "colorblind" }));
                assert.equal(saved.status, 200);
                assert.deepEqual(JSON.parse(saved.body), { chosen: { scheme: "light", vision: "colorblind" } });

                const page = await send(session.server, "GET", "/__tripwire__/worker");
                assert.includes(shellTag(page.body), "data-default-theme=\"dim\" data-default-zoom=\"150\" data-theme=\"light\" data-scheme=\"light\" data-vision=\"colorblind\" style=\"--ui-zoom: 1.5\" tabindex=\"-1\">",
                    "the run's own values still beside them, for Reset");

                // Choosing what the run sets forgets the choice
                await send(session.server, "POST", "/api/ui-settings", JSON.stringify({ scheme: "dim" }));
                assert.deepEqual(JSON.parse((await send(session.server, "GET", "/api/ui-settings")).body), { chosen: { vision: "colorblind" } });

                const bad = await send(session.server, "POST", "/api/ui-settings", JSON.stringify({ scheme: "neon" }));
                assert.equal(bad.status, 400);
                assert.includes(JSON.parse(bad.body).error, "\"neon\" is not a color scheme");
                assert.equal((await send(session.server, "POST", "/api/ui-settings", "[1]")).status, 400, "not a theme at all");
            });

            // The next run in the project: the choices made over what it still sets apply, and those made over
            // a value it has since changed do not
            await withProjectSession({ browserTheme: { scheme: "dim", zoom: 125 } }, async (session) => {
                await send(session.server, "POST", "/api/ui-settings", JSON.stringify({ scheme: "light", zoom: 175 }));
            });
            await withProjectSession({ browserTheme: { scheme: "dark", zoom: 125 } }, async (session) => {
                const tag = shellTag((await send(session.server, "GET", "/__tripwire__/browser")).body);
                assert.includes(tag, "data-theme=\"dark\"", "Light was chosen over Low light, and this run sets Dark: the run's wins again");
                assert.includes(tag, "data-vision=\"colorblind\"", "the run left color vision alone");
                assert.includes(tag, "style=\"--ui-zoom: 1.75\"", "the zoom was chosen over this run's 125%");
            });

            assert.isTrue(fs.existsSync(path.join(scratch, "node_modules", ".cache", "tripwire", "ui-settings.json")), "kept in the project's cache");
        });

        it("takes Appearance choices only from the page itself, and no more than a theme's worth", async () => {
            await withProjectSession({}, async (session) => {
                const host = new URL(session.server.url).host;
                const post = (headers: { [name: string]: string }, body?: string) => send(session.server, "POST", "/api/ui-settings", body !== undefined ? body : JSON.stringify({ scheme: "dark" }), headers);

                assert.equal((await post({ origin: "http://" + host })).status, 200, "from the page's own origin");
                assert.equal((await post({ origin: "null" })).status, 200, "from a sandboxed frame or a file, which must still send JSON");
                const port = new URL(session.server.url).port;
                assert.equal((await post({ host: "localhost:" + port, origin: "http://localhost:" + port })).status, 200, "by a loopback name");
                assert.equal((await post({ host: "localhost.:" + port })).status, 200, "a fully qualified name, with its trailing dot");

                assert.equal((await post({ origin: "https://example.com" })).status, 403, "from a page on another site");
                assert.equal((await post({ origin: "not a url" })).status, 403);
                const rebound = await post({ host: "rebound.example.com:" + port, origin: "http://rebound.example.com:" + port });
                assert.equal(rebound.status, 403, "from a page whose own name was pointed at this machine, whose Origin and Host agree");
                assert.includes(JSON.parse(rebound.body).error, "this server answers only to this machine's own names");
                assert.includes(JSON.parse(rebound.body).error, "--allowed-host", "and says how to allow a name of the user's own");
                assert.equal((await post({ "content-type": "text/plain" })).status, 415, "a text or form body, which another site can send without asking first");

                assert.equal((await post({}, JSON.stringify({ scheme: "light", pad: "x".repeat(10000) }))).status, 413, "far more than a theme");

                const notWord = await post({}, "{\"scheme\":{\"toString\":1}}");
                assert.equal(notWord.status, 400, "a part that is not a word is refused, not a failure of the server");
                assert.includes(JSON.parse(notWord.body).error, "not a word");

                const put = await send(session.server, "PUT", "/api/ui-settings", "{}");
                assert.equal(put.status, 405);
                assert.equal(put.headers.allow, "GET, POST");

                assert.deepEqual(JSON.parse((await send(session.server, "GET", "/api/ui-settings")).body), { chosen: { scheme: "dark" } }, "only the page's own choice was kept");
                await post({}, JSON.stringify({ scheme: "system" }));
            });
        });

        it("keeps the choices of a page reached by a name the run allows, and only those names", async () => {
            await withProjectSession({ allowedHosts: [ ".app.github.dev", "tests" ] }, async (session) => {
                const port = new URL(session.server.url).port;
                const post = (host: string) => send(session.server, "POST", "/api/ui-settings", JSON.stringify({ zoom: 125 }), { host: host + ":" + port, origin: "http://" + host + ":" + port });

                assert.equal((await post("tests")).status, 200, "a container's service name");
                assert.equal((await post("box-4000.app.github.dev")).status, 200, "a name in an allowed domain, a port forwarder's");
                assert.equal((await post("app.github.dev")).status, 200, "and the domain itself");
                assert.equal((await post("app.github.dev.attacker.example")).status, 403, "never a name that only starts with one");
                assert.equal((await post("tests.attacker.example")).status, 403);
                await send(session.server, "POST", "/api/ui-settings", JSON.stringify({ zoom: 100 }));
            });
        });

        it("keeps the latest of each part a page sent, whatever order its sends arrive in", async () => {
            await withProjectSession({}, async (session) => {
                const post = (body: any) => send(session.server, "POST", "/api/ui-settings", JSON.stringify(body));
                const kept = async () => JSON.parse((await send(session.server, "GET", "/api/ui-settings")).body).chosen;

                await post({ page: "p1", seq: 3, choices: { zoom: 150 } });
                await post({ page: "p1", seq: 2, choices: { zoom: 125, vision: "colorblind" } });
                assert.deepEqual(await kept(), { zoom: 150, vision: "colorblind" }, "the earlier send's zoom changes nothing; its vision, no later send set, is kept");

                await post({ page: "p2", seq: 1, choices: { zoom: 110 } });
                assert.deepEqual(await kept(), { zoom: 110, vision: "colorblind" }, "another page's sends are numbered on their own");

                await post({ page: "p1", seq: "x", choices: { zoom: 90 } });
                assert.deepEqual((await kept()).zoom, 90, "a send with no number to go by is kept as it arrives");

                await post({ scheme: "system", vision: "standard", zoom: 100 });
            });
        });

        it("finds no page or API named after an Object.prototype property, rather than hanging on Object's own", async () => {
            await withProjectSession({}, async (session) => {
                for (const name of [ "/constructor", "/toString", "/hasOwnProperty", "/api/constructor", "/api/toString", "/api/__proto__" ]) {
                    assert.equal((await send(session.server, "GET", name)).status, 404, name);
                }
            });
        });

        it("draws its directory listings in the same theme", async () => {
            await withProjectSession({ browserTheme: { scheme: "dim" } }, async (session) => {
                const listing = await send(session.server, "GET", "/");
                assert.includes(listing.body, "data-theme=\"dim\"");
            });
        });

        it("serves its help page in the page's style and Appearance choices, linked from the server root", async () => {
            await withProjectSession({ browserStyle: "slate", browserTheme: { scheme: "dim" } }, async (session) => {
                await send(session.server, "POST", "/api/ui-settings", JSON.stringify({ vision: "colorblind" }));

                const help = await send(session.server, "GET", "/__tripwire__/help");
                assert.equal(help.status, 200);
                assert.equal(help.headers["content-type"], "text/html; charset=utf-8");
                assert.includes(help.body, "<div class=\"app-shell style-slate\" data-theme=\"dim\" data-scheme=\"dark\" data-vision=\"colorblind\" tabindex=\"-1\" autofocus>");
                assert.includes(help.body, "<h1 id=\"tripwire-server-help\">Tripwire server help</h1>");
                assert.includes((await send(session.server, "GET", "/")).body, "<a href=\"/__tripwire__/help\">Help</a>");
            });
        });

        it("serves the test frame, loading the bundle only for the browser target", async () => {
            await withSession({}, builders(makeGraph()), async (session) => {
                const browser = await send(session.server, "GET", "/__tripwire__/test-frame");
                const worker = await send(session.server, "GET", "/__tripwire__/test-frame?target=worker");

                assert.equal(browser.headers["cross-origin-opener-policy"], "same-origin");
                // A frame header is checked against every page above the frame: it would block the test frame
                // whenever the runner's page is itself held in a frame, such as an IDE's browser
                const pages = [ browser, worker, await send(session.server, "GET", "/__tripwire__/browser"), await send(session.server, "GET", "/__tripwire__/worker") ];
                pages.forEach((page) => {
                    assert.isUndefined(page.headers["content-security-policy"], "the runner's page and its frame may be held in a frame");
                    assert.isUndefined(page.headers["x-frame-options"], "the runner's page and its frame may be held in a frame");
                });
                assert.includes(browser.body, "<script src=\"/__tripwire__/bundle-browser.js\" defer></script>");
                assert.includes(browser.body, "/__tripwire__/runner-client.js");
                assert.isFalse(worker.body.indexOf("bundle-browser.js") !== -1);
            });
        });

        it("serves the modules as one bundle per target, with the merged map", async () => {
            await withSession({}, builders(makeGraph()), async (session) => {
                assert.equal((await send(session.server, "GET", "/__tripwire__/bundle-browser.js")).status, 404, "not built until the page is used");
                await send(session.server, "GET", "/__tripwire__/browser");
                const bundle = await send(session.server, "GET", "/__tripwire__/bundle-browser.js");
                const map = await send(session.server, "GET", "/__tripwire__/bundle-browser.js.map");

                assert.equal(bundle.headers["content-type"], "application/javascript; charset=utf-8");
                assert.includes(bundle.body, "__tripwireDefine__(\"/test/a.test.js\"");
                assert.includes(bundle.body, "require(\"../src/helper\")", "as it was compiled");
                assert.includes(bundle.body, "\n}, {\"../src/helper\":\"/src/helper.js\"});\n", "with what that is");
                assert.equal(map.headers["content-type"], "application/json; charset=utf-8");
                assert.deepEqual(JSON.parse(map.body).sources, [ "/src/helper.ts" ]);

                assert.equal((await send(session.server, "GET", "/__tripwire__/bundle-worker.js")).status, 404, "not built until the worker page is used");
                await send(session.server, "GET", "/__tripwire__/worker");
                assert.includes((await send(session.server, "GET", "/__tripwire__/bundle-worker.js")).body, "__tripwireDefine__");
            });
        });

        it("serves each module on its own when bundling is off", async () => {
            await withSession({ bundle: false }, builders(makeGraph()), async (session) => {
                const frame = await send(session.server, "GET", "/__tripwire__/test-frame");
                const entry = await send(session.server, "GET", "/test/a.test.js");
                const map = await send(session.server, "GET", "/src/helper.js.map");
                const payload = JSON.parse((await send(session.server, "GET", "/api/payload-worker")).body);

                assert.includes(frame.body, "<script src=\"/test/a.test.js\" defer></script>");
                assert.includes(frame.body, "<script src=\"/src/helper.js\" defer></script>");
                assert.includes(entry.body, "__tripwireDefine__(\"/test/a.test.js\"");
                assert.equal(map.headers["content-type"], "application/json; charset=utf-8");
                assert.deepEqual(payload.moduleUrls, makeGraph().moduleUrls);
            });
        });

        it("serves the run payload for each target", async () => {
            await withSession({ timeout: 1234, reporter: [ "dot" ] }, builders(makeGraph()), async (session) => {
                const payload = JSON.parse((await send(session.server, "GET", "/api/payload")).body);
                const browser = JSON.parse((await send(session.server, "GET", "/api/payload-browser")).body);
                const worker = JSON.parse((await send(session.server, "GET", "/api/payload-worker")).body);

                assert.deepEqual(payload.entryIds, [ "/test/a.test.js" ]);
                assert.equal(payload.settings.timeout, 1234);
                assert.deepEqual(payload.settings.reporter, [ "dot" ]);
                assert.deepEqual(payload.settings.server, { url: session.server.url, port: session.server.port, isRunning: true });
                assert.deepEqual(browser, payload);
                assert.deepEqual(worker.moduleUrls, { bundle: "/__tripwire__/bundle-worker.js" });
                assert.equal((await send(session.server, "POST", "/api/payload", "{}")).status, 404);
            });
        });

        it("reports each target's build generation for the page's freshness check", async () => {
            await withSession({}, builders(makeGraph()), async (session) => {
                assert.deepEqual(JSON.parse((await send(session.server, "GET", "/__tripwire__/check-fresh?target=worker")).body), { generation: 0 });

                await send(session.server, "GET", "/__tripwire__/browser");
                assert.deepEqual(JSON.parse((await send(session.server, "GET", "/__tripwire__/check-fresh")).body), { generation: 1 });
            });
        });

        it("redirects the bare runtime folder home and refuses anything but GET", async () => {
            await withSession({}, builders(makeGraph()), async (session) => {
                const redirect = await send(session.server, "GET", "/__tripwire__/");
                const post = await send(session.server, "POST", "/__tripwire__/browser", "{}");

                assert.equal(redirect.status, 302);
                assert.equal(redirect.headers.location, "/");
                assert.equal(post.status, 404, "a page to read, not to post to -- as the server answers every page");
            });
        });

        it("serves vendor files from disk and the runner's icon", async () => {
            await withSession({}, builders(makeGraph()), async (session) => {
                // The registry is only filled once a target is built
                await send(session.server, "GET", "/__tripwire__/browser");
                const vendor = await send(session.server, "GET", "/node_modules/vendor/index.js");
                const icon = await send(session.server, "GET", "/favicon.ico");

                assert.equal(vendor.headers["content-type"], "application/javascript; charset=utf-8");
                assert.equal(vendor.body, "module.exports = \"vendor\";\n");
                assert.equal(icon.headers["content-type"], "image/x-icon");
                assert.isTrue(icon.raw.equals(fs.readFileSync(path.resolve(__dirname, "../../../src/ux/images/favicon.ico"))));
            });
        });

        it("falls through to the server root for runner files this build does not have", async () => {
            write("served/hello.txt", "hello");

            await withSession({ serverRoot: scratch }, builders(makeGraph()), async (session) => {
                const runtime = await Promise.all([ "/runner-client.js", "/runner-worker.js", "/runner-client.js.map", "/runner-worker.js.map", "/tripwire.js.map", "/src/missing.ts" ]
                    .map((url) => send(session.server, "GET", url)));
                const listing = await send(session.server, "GET", "/served/");
                const file = await send(session.server, "GET", "/served/hello.txt");

                runtime.forEach((res) => assert.equal(res.status, 404));
                assert.includes(listing.body, "hello.txt");
                assert.equal(file.body, "hello");
            });
        });

        it("logs the messages the page sends", async () => {
            await withSession({}, builders(makeGraph()), async (session) => {
                assert.equal((await send(session.server, "POST", "/api/log", JSON.stringify({ entries: [ { level: "info", message: "first" }, { message: "second" } ] }))).status, 204);
                await send(session.server, "POST", "/api/log", "not json");

                const logged = logs.join("\n");
                assert.includes(logged, "first");
                assert.includes(logged, "second");
                assert.includes(logged, "not json");
            });
        });

        describe("the places in the test files", () => {
            const SOURCE = "interface IOptions {\n    name: string;\n}\n\nexport function fail(options: IOptions): void {\n    throw new Error(options.name);\n}\n";

            // A graph whose one test is compiled without a map, as it is for a Puppeteer run
            function makeFailingGraph(): IBrowserWorkerModuleGraph {
                const file = write("test/fail.test.ts", SOURCE);
                write("tsconfig.json", JSON.stringify({ compilerOptions: { target: "es2018", module: "commonjs", types: [] } }));
                const moduleId = file.split(path.sep).join("/");
                const graph = makeGraph();
                graph.modules[moduleId] = transpileTypeScriptSource(file, SOURCE, scratch);
                graph.moduleUrls[moduleId] = "/test/fail.test.js";

                return graph;
            }

            // The frame a browser gives for the throw in what it was served, and the one for the test file
            async function frames(session: IBrowserRunnerSession, url: string): Promise<{ served: string, original: string }> {
                await send(session.server, "GET", "/__tripwire__/browser");
                const lines = (await send(session.server, "GET", url)).body.split("\n");
                const line = lines.findIndex((text) => text.indexOf("throw new Error") !== -1);

                return {
                    served: "    at fail (" + session.server.url.replace(/\/$/, "") + url + ":" + (line + 1) + ":" + (lines[line].indexOf("throw") + 1) + ")",
                    original: "    at fail (" + path.join(scratch, "test/fail.test.ts").split(path.sep).join("/") + ":6:5)"
                };
            }

            it("are in what the page logs, and in the failures a run reports, bundled or not", async () => {
                for (const bundle of [ true, false ]) {
                    await withSession({ bundle: bundle }, builders(makeFailingGraph()), async (session) => {
                        const at = await frames(session, bundle ? "/__tripwire__/bundle-browser.js" : "/test/fail.test.js");

                        assert.equal(session.mapText(at.served), at.original);

                        logs = [];
                        await send(session.server, "POST", "/api/log", JSON.stringify({ entries: [ { level: "info", message: "Error: broke\n" + at.served } ] }));
                        assert.includes(logs.join("\n"), at.original);

                        const completion = session.nextCompletion();
                        await send(session.server, "POST", "/api/result", JSON.stringify({ summary: {
                            hookFailures: [ { message: "hook", stack: "Error: hook\n" + at.served }, { message: "no stack" } ],
                            uncaughtErrors: [ { message: "late", stack: "Error: late\n" + at.served } ]
                        } }));
                        const summary = (await completion).summary;
                        assert.equal(summary.hookFailures[0].stack, "Error: hook\n" + at.original);
                        assert.equal(summary.uncaughtErrors[0].stack, "Error: late\n" + at.original);

                        const failed = session.nextCompletion().then(() => "", (e) => e.message);
                        await send(session.server, "POST", "/api/result", JSON.stringify({ error: "could not load\n" + at.served }));
                        assert.equal(await failed, "could not load\n" + at.original);
                    });
                }
            });

            it("are not guessed at once the file is no longer what was served", async () => {
                await withSession({}, builders(makeFailingGraph()), async (session) => {
                    const at = await frames(session, "/__tripwire__/bundle-browser.js");

                    write("test/fail.test.ts", "export const changed = 1;\n");
                    invalidateTypeScriptProgramCache();

                    assert.equal(session.mapText(at.served), at.served);
                });
            });

            it("are those of the file itself for a module that is served as it was written", async () => {
                await withSession({}, builders(makeFailingGraph()), async (session) => {
                    await send(session.server, "GET", "/__tripwire__/browser");
                    const lines = (await send(session.server, "GET", "/__tripwire__/bundle-browser.js")).body.split("\n");
                    const line = lines.findIndex((text) => text.indexOf("exports.a = helper") !== -1) + 1;

                    assert.equal(session.mapText(session.server.url.replace(/\/$/, "") + "/__tripwire__/bundle-browser.js:" + line + ":3"),
                        path.join(scratch, "test/a.test.js").split(path.sep).join("/") + ":2:3");
                });
            });

            it("are those a module's own map gives, for one that was served with its map", async () => {
                await withSession({}, builders(makeGraph()), async (session) => {
                    await send(session.server, "GET", "/__tripwire__/browser");
                    const lines = (await send(session.server, "GET", "/__tripwire__/bundle-browser.js")).body.split("\n");
                    const line = lines.findIndex((text) => text.indexOf("module.exports = 1;") !== -1) + 1;

                    assert.equal(session.mapText(session.server.url.replace(/\/$/, "") + "/__tripwire__/bundle-browser.js:" + line + ":1"),
                        path.join(scratch, "src/helper.ts").split(path.sep).join("/") + ":1:1");
                });
            });

            afterEach(() => {
                invalidateTypeScriptProgramCache();
            });
        });

        it("fails the worker script request when the runner was built without it", async () => {
            await withSession({}, builders(makeGraph()), async (session) => {
                assert.equal((await send(session.server, "GET", "/api/worker-script")).status, 500);
                assert.equal((await send(session.server, "POST", "/api/worker-script", "{}")).status, 404);
            });
        });

        it("resolves the next completion with the results the page reports", async () => {
            await withSession({}, builders(makeGraph()), async (session) => {
                const completion = session.nextCompletion();
                const res = await send(session.server, "POST", "/api/result", JSON.stringify({ summary: { passed: 2 }, coverage: { a: 1 } }));

                assert.equal(res.status, 202);
                assert.deepEqual(await completion, { summary: { passed: 2 }, coverage: { a: 1 } });
            });
        });

        it("rejects the completion for a failed run or a missing summary, and ignores results nobody waits for", async () => {
            await withSession({}, builders(makeGraph()), async (session) => {
                await send(session.server, "POST", "/api/result", JSON.stringify({ summary: { ignored: true } }));

                const failures: string[] = [];
                for (const body of [ JSON.stringify({ error: "the page crashed" }), "{}", "not json" ]) {
                    // Settled as soon as the result arrives, so handled before it is sent
                    const outcome = session.nextCompletion().then(() => "resolved", (e) => e.message);
                    await send(session.server, "POST", "/api/result", body);
                    failures.push(await outcome);
                }

                assert.deepEqual(failures, [ "the page crashed", "No summary returned from browser runner UI.", "not json" ]);
                assert.equal((await send(session.server, "GET", "/api/result")).status, 404);
            });
        });

        it("builds a target ahead of time, and lists the files it would watch", async () => {
            const graph = makeGraph();
            const graphBuilders = builders(graph, true);

            await withSession({}, graphBuilders, async (session) => {
                assert.deepEqual(session.getWatchFiles("worker"), []);
                session.prepare("worker");

                assert.deepEqual(graphBuilders.builds, [ "worker" ]);
                assert.sameMembers(session.getWatchFiles("worker"), Object.keys(graph.modules).filter((id) => id.indexOf("/__tripwire__/") !== 0));
            });
        });

        it("uses a custom UX provider, framing the tests itself when the provider does not", async () => {
            const provider = write("ux-provider.js", [
                "exports.createBrowserRunnerHtml = (target, style) => '<custom ' + target + ' ' + style + '>';",
                "exports.createFsDirListingHtml = () => '<listing>';"
            ].join("\n"));

            await withSession({ uxProvider: provider }, builders(makeGraph()), async (session) => {
                assert.equal((await send(session.server, "GET", "/__tripwire__/browser")).body, "<custom browser classic>");
                assert.equal((await send(session.server, "GET", "/__tripwire__/help")).status, 404, "a provider without a help page has none");

                const frame = (await send(session.server, "GET", "/__tripwire__/test-frame")).body;
                assert.includes(frame, "data-runner-target=\"browser\"");
                assert.includes(frame, "<script src=\"/__tripwire__/bundle-browser.js\" defer></script><script src=\"/__tripwire__/runner-client.js\" defer></script>");
            });
        });

        it("instruments the modules for coverage when asked", async () => {
            const orgCwd = process.cwd();
            const graph = makeGraph();
            let session: IBrowserRunnerSession;

            // The session takes the project folder, and so the coverage scope, from where it starts
            process.chdir(scratch);
            try {
                session = await _startBrowserRunnerSession(builders(graph), { bindAddress: "127.0.0.1", coverage: true });
            } finally {
                process.chdir(orgCwd);
            }

            try {
                await send(session.server, "GET", "/__tripwire__/browser");
                const bundle = (await send(session.server, "GET", "/__tripwire__/bundle-browser.js")).body;
                assert.includes(bundle, "__coverage__");
            } finally {
                await Promise.resolve(session.server.stop());
                session.dispose();
            }
        });
    });

    describe("_runInteractiveBrowserTarget", () => {
        // Starts a run, then reports `body` the way the page would. The run settles as soon as the
        // report arrives, so its outcome is captured before the report is sent.
        async function runAndReport(target: string, body: string, launchMode: string = "print"): Promise<{ outcome: Promise<{ value: any, error: any }>, url: string }> {
            const firstLog = logs.length;
            const outcome = _runInteractiveBrowserTarget(target, builders(makeGraph()), { bindAddress: "127.0.0.1" }, launchMode)
                .then((value) => ({ value: value, error: null as any }), (error) => ({ value: null as any, error: error }));

            let url = "";
            for (let lp = 0; lp < 200 && !url; lp++) {
                await new Promise((resolve) => setTimeout(resolve, 10));
                const line = logs.slice(firstLog).filter((msg) => msg.indexOf("Runner URL: ") === 0)[0];
                url = line ? line.substring("Runner URL: ".length) : "";
            }

            assert.isTrue(!!url, "the runner url was printed");
            const origin = new URL(url);
            await send({ url: origin.origin + "/" } as any, "POST", "/api/result", body);

            return { outcome, url };
        }

        it("prints the runner url and resolves with the summary the page reports", async () => {
            const { outcome, url } = await runAndReport("worker", JSON.stringify({ summary: { passed: 1 } }));
            const settled = await outcome;
            const result = settled.value;

            assert.isNull(settled.error);
            assert.isTrue(/^http:\/\/127\.0\.0\.1:\d+\/__tripwire__\/worker$/.test(url), url);
            assert.deepEqual(result.summary, { passed: 1 });
            assert.equal(result.reportMs, 0);
            assert.includes(logs.join("\n"), "Open this URL in your browser to start the run: " + url);
        });

        describe("opening the system browser", () => {
            const childProcess = createRequire(__filename)("child_process");
            const orgSpawn = childProcess.spawn;
            const orgPlatform = Object.getOwnPropertyDescriptor(process, "platform");
            let spawned: any[];

            function onPlatform(platform: string): void {
                Object.defineProperty(process, "platform", { value: platform, configurable: true, enumerable: true, writable: false });
            }

            beforeEach(() => {
                spawned = [];
                childProcess.spawn = (command: string, args: string[], options: any) => {
                    const call = { command: command, args: args, options: options, unref: 0 };
                    spawned.push(call);

                    return { unref: () => call.unref++ };
                };
            });

            afterEach(() => {
                childProcess.spawn = orgSpawn;
                Object.defineProperty(process, "platform", orgPlatform);
            });

            async function openOn(platform: string): Promise<string> {
                onPlatform(platform);
                const { outcome, url } = await runAndReport("browser", JSON.stringify({ summary: { passed: 1 } }), "open");
                assert.isNull((await outcome).error);

                return url;
            }

            it("uses start on Windows, without a console window", async () => {
                const url = await openOn("win32");

                assert.equal(spawned.length, 1);
                assert.equal(spawned[0].command, "cmd");
                assert.deepEqual(spawned[0].args, [ "/c", "start", "", url ]);
                assert.isTrue(spawned[0].options.windowsHide);
                assert.isTrue(spawned[0].options.detached);
                assert.equal(spawned[0].unref, 1, "the CLI does not wait for the browser");
                assert.includes(logs.join("\n"), "Opening browser via OS default handler...");
                assert.includes(logs.join("\n"), "If the browser did not open, use this URL: " + url);
            });

            it("uses open on macOS and xdg-open elsewhere", async () => {
                const macUrl = await openOn("darwin");
                const linuxUrl = await openOn("linux");

                assert.deepEqual(spawned.map((call) => [ call.command, call.args ]), [ [ "open", [ macUrl ] ], [ "xdg-open", [ linuxUrl ] ] ]);
            });

            it("prints the url to open when the browser cannot be started", async () => {
                childProcess.spawn = () => {
                    throw new Error("spawn ENOENT");
                };

                const url = await openOn("linux");

                assert.includes(logs.join("\n"), "Unable to auto-open browser. Open this URL manually: " + url);
            });
        });

        it("stops the server and passes the failure on when the page reports one", async () => {
            const { outcome, url } = await runAndReport("browser", JSON.stringify({ error: "the page crashed" }));
            const failure = (await outcome).error;

            assert.equal(failure && failure.message, "the page crashed");
            assert.includes(url, "/__tripwire__/browser");
        });
    });

    describe("_startInteractiveSession", () => {
        // Starts a session of the scratch project from a command line's arguments alone, with none of a
        // config file's, as a program or a test would
        function startIn(args: string[], target: string): Promise<IBrowserRunnerSession> {
            const orgCwd = process.cwd();
            fs.mkdirSync(path.join(scratch, "node_modules"), { recursive: true });
            process.chdir(scratch);
            try {
                return _startInteractiveSession(Object.assign(_parseArgs(args, {}), { bindAddress: "127.0.0.1" }), target);
            } finally {
                process.chdir(orgCwd);
            }
        }

        it("serves the runner pages and builds the test files the arguments name", async () => {
            write("test/a.worker.test.js", "exports.a = 1;\n");
            write("test/b.worker.test.js", "exports.b = 2;\n");
            write("other/c.worker.test.js", "exports.c = 3;\n");
            write("node_modules/@nevware21/tripwire/package.json", JSON.stringify({ name: "@nevware21/tripwire", version: "1.0.0", main: "main.js" }));
            write("node_modules/@nevware21/tripwire/main.js", "exports.it = function () {};\n");

            const session = await startIn([ "--target", "worker", "./test/*.worker.test.js" ], "worker");
            try {
                assert.deepEqual(session.getWatchFiles("worker"), [], "nothing is built until its page is asked for");
                assert.equal((await send(session.server, "GET", "/__tripwire__/worker")).status, 200);

                const built = session.getWatchFiles("worker").map((file) => path.basename(file));
                assert.includeMembers(built, [ "a.worker.test.js", "b.worker.test.js" ]);
                assert.notIncludeMembers(built, [ "c.worker.test.js" ], "a file the pattern does not match");
            } finally {
                await Promise.resolve(session.server.stop());
                session.dispose();
            }
        });

        it("refuses arguments that name no test file, as the CLI does", async () => {
            write("test/a.test.js", "exports.a = 1;\n");

            let caught: any = null;
            try {
                await startIn([ "./spec/*.test.js" ], "browser");
            } catch (e) {
                caught = e;
            }

            assert.isTrue(_isUserError(caught), "a mistake of the command line's, not a crash");
            assert.equal(caught.message, "No files matched: ./spec/*.test.js");
        });
    });
});
