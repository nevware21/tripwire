/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execFile } from "child_process";
import { replaceAnsi } from "@nevware21/chromacon";
import { assert } from "@nevware21/tripwire";

const RUNNER_DIR = path.resolve(__dirname, "../../..");
const LAUNCHER = path.resolve(__dirname, "../support/cliFromSource.js");

const TS_CONFIG = {
    compilerOptions: { target: "es2018", module: "commonjs", esModuleInterop: true, skipLibCheck: true, types: [] as string[], lib: [ "es2018" ] },
    include: [ "test/**/*.ts" ]
};

// A stand-in for puppeteer, installed in the browser fixture's node_modules: its one page reports a run
// to the server it is pointed at, passing for the browser target and failing for the worker target, or
// the error a test file throws as it loads, as a page reports one, read from the project it runs in.
// Any other page (the CLI's warm-up) fails to load.
const FAKE_PUPPETEER = [
    "const fs = require(\"fs\");",
    "const http = require(\"http\");",
    "function report(url) {",
    "    const target = new URL(url);",
    "    const failed = target.pathname.indexOf(\"/worker\") !== -1 ? 1 : 0;",
    "    const thrown = fs.existsSync(\"test/a.test.ts\") && /throw new Error\\(\"([^\"]*)\"\\)/.exec(fs.readFileSync(\"test/a.test.ts\", \"utf8\"));",
    "    const body = JSON.stringify(thrown ? { error: \"Error: \" + thrown[1] } : { summary: { total: 1, passed: 1 - failed, failed: failed, skipped: 0, pending: 0, duration: 1 } });",
    "    return new Promise((resolve, reject) => {",
    "        const req = http.request({ host: target.hostname, port: target.port, method: \"POST\", path: \"/api/result\", agent: false,",
    "            headers: { \"content-type\": \"application/json\", \"content-length\": Buffer.byteLength(body) } }, (res) => {",
    "            res.resume();",
    "            res.on(\"end\", resolve);",
    "        });",
    "        req.on(\"error\", reject);",
    "        req.end(body);",
    "    });",
    "}",
    "exports.launch = async function () {",
    "    const page = {",
    "        on: function () {},",
    "        goto: async function (url) {",
    "            if (url.indexOf(\"/__tripwire__/\") === -1) {",
    "                throw new Error(\"nothing is listening\");",
    "            }",
    "            await report(url);",
    "        }",
    "    };",
    "    return { on: function () {}, pages: async () => [ page ], newPage: async () => page, close: async () => {} };",
    "};",
    ""
].join("\n");

const BROWSER_TEST = "import { describe, it } from \"@nevware21/tripwire\";\ndescribe(\"browser\", () => {\n    it(\"runs\", () => {\n    });\n});\n";

const BROWSER_FILES: { [file: string]: string } = {
    "package.json": JSON.stringify({ name: "@nevware21/tripwire", version: "0.0.0" }),
    "src/index.ts": "export function describe(name: string, fn: () => void): void {\n    fn();\n}\nexport function it(name: string, fn: () => void): void {\n    fn();\n}\n",
    "test/a.test.ts": BROWSER_TEST,
    "test/setup.ts": "export const setup = true;\n",
    "node_modules/puppeteer/package.json": JSON.stringify({ name: "puppeteer", version: "0.0.0", main: "index.js" }),
    "node_modules/puppeteer/index.js": FAKE_PUPPETEER
};

const BROWSER_TS_CONFIG = { compilerOptions: TS_CONFIG.compilerOptions, include: [ "src/**/*.ts", "test/**/*.ts" ] };

const BROKEN = "export const broken: number = \"not a number\";\n";

// What TypeScript makes of it runs, with one of its two tests
const SYNTAX_ERROR = "import { describe, it } from \"@nevware21/tripwire\";\ndescribe(\"lost\", () => {\n    it(\"one\", () => {\n    it(\"two\", () => {\n    });\n});\n";

const WATCH_HELPER = "export const expected: number = 2;\n";

const WATCH_TEST = "import { it, assert } from \"@nevware21/tripwire\";\nimport { expected } from \"./helper\";\nit(\"adds\", () => {\n    assert.equal(1 + 1, expected);\n});\n";

interface IInvocation {
    args: string[];
    exitCode: number;
    out: string[];
    err: string[];
    spawned: string[][];
}

/**
 * The tripwire CLI run end to end against small throwaway projects, loaded from the runner's sources so
 * a coverage run measures them (the rest of this suite runs under the bundled CLI). Every invocation
 * runs in one child process, one after another; each test below then checks what one of them printed
 * and the exit code it left.
 */
describe("tripwire cli, run from source", function () {
    // One child process compiles the runner and runs every invocation
    this.timeout(300000);

    let scratch: string;
    let projects: { [name: string]: string };
    let results: { [name: string]: IInvocation };

    function write(dir: string, name: string, text: string): string {
        const file = path.join(dir, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text, "utf8");

        return file;
    }

    // A project whose node_modules links back to this repo's tripwire, as an installed one would --
    // unless `noTripwire` leaves it out
    function makeProject(name: string, files: { [file: string]: string }, tsconfig?: any, noTripwire?: boolean): string {
        const dir = path.join(scratch, name);
        fs.mkdirSync(path.join(dir, "node_modules", "@nevware21"), { recursive: true });
        if (!noTripwire) {
            fs.symlinkSync(path.dirname(require.resolve("@nevware21/tripwire/package.json")), path.join(dir, "node_modules", "@nevware21", "tripwire"), "junction");
        }

        write(dir, "tsconfig.json", JSON.stringify(tsconfig || TS_CONFIG));
        Object.keys(files).forEach((file) => write(dir, file, files[file]));

        return dir;
    }

    function run(name: string): IInvocation {
        const result = results[name];
        assert.isObject(result, "the '" + name + "' invocation ran");

        return result;
    }

    function out(name: string): string {
        return replaceAnsi(run(name).out.join("\n"), "");
    }

    function err(name: string): string {
        return replaceAnsi(run(name).err.join("\n"), "");
    }

    before(async () => {
        // The real path, as the CLI prints paths from its working directory (on macOS the temp folder is a link)
        scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-cli-source-")));

        const passing = [
            "import { describe, it, assert } from \"@nevware21/tripwire\";",
            "describe(\"passing\", () => {",
            "    it(\"adds\", () => {",
            "        assert.equal(1 + 1, 2);",
            "    });",
            "    it(\"joins\", () => {",
            "        assert.equal([ \"a\", \"b\" ].join(\"\"), \"ab\");",
            "    });",
            "});",
            ""
        ].join("\n");

        projects = {
            pass: makeProject("pass", {
                "test/pass.test.ts": passing,
                "setup.js": "console.log(\"setup loaded\");\n",
                "reject.js": "Promise.reject(new Error(\"left by a preload\"));\n",
                // An enum, which neither Node 18 and 20 nor the type stripping of a later Node can load. This
                // launcher's own hook would load it whenever it came, so typedPreload.test.ts runs it through
                // the built CLI as well
                "typed-setup.ts": [
                    "enum Mode { Ready = 1 }",
                    "const ready: number = Mode.Ready;",
                    "(globalThis as any).__typedSetup = ready;",
                    "console.log(\"typed setup loaded: \" + ready);",
                    ""
                ].join("\n"),
                "js/plain.test.js": [
                    "const { describe, it, assert } = require(\"@nevware21/tripwire\");",
                    "describe(\"plain\", () => {",
                    "    it(\"sees what the typed setup set\", () => {",
                    "        assert.equal(globalThis.__typedSetup, 1);",
                    "    });",
                    "});",
                    ""
                ].join("\n")
            }),
            fail: makeProject("fail", {
                "test/fail.test.ts": [
                    "import { describe, it, assert } from \"@nevware21/tripwire\";",
                    "describe(\"failing\", () => {",
                    "    it(\"fails\", () => {",
                    "        assert.equal(1, 2);",
                    "    });",
                    "    it(\"is never reached with --bail\", () => {",
                    "        assert.ok(true);",
                    "    });",
                    "});",
                    ""
                ].join("\n"),
                // Another file, so another suite of the run's: --bail stopped only the failing one
                "test/later.test.ts": [
                    "import { describe, it, assert } from \"@nevware21/tripwire\";",
                    "describe(\"later\", () => {",
                    "    it(\"is in another file --bail never reaches\", () => {",
                    "        console.log(\"the later file ran\");",
                    "        assert.ok(true);",
                    "    });",
                    "});",
                    ""
                ].join("\n")
            }),
            hooks: makeProject("hooks", {
                // A failing `after` hook belongs to no test, so it reaches no pass/fail count
                "test/hook.test.ts": [
                    "import { describe, it, after } from \"@nevware21/tripwire\";",
                    "describe(\"hooked\", () => {",
                    "    after(() => {",
                    "        throw new Error(\"teardown broke\");",
                    "    });",
                    "    it(\"passes\", () => {",
                    "    });",
                    "});",
                    ""
                ].join("\n")
            }),
            typeError: makeProject("typeError", {
                "test/bad.test.ts": "import { it } from \"@nevware21/tripwire\";\nconst count: number = \"not a number\";\nit(\"never runs\", () => count);\n"
            }),
            scope: makeProject("scope", {
                "test/a.test.ts": passing,
                "test/b.test.ts": passing.replace("\"passing\"", "\"also passing\"")
            }, { compilerOptions: TS_CONFIG.compilerOptions, files: [ "test/a.test.ts" ] }),
            loadError: makeProject("loadError", {
                "test/load.test.ts": "throw new Error(\"broken at load\");\n"
            }),
            syntaxNode: makeProject("syntaxNode", {
                "test/a.test.ts": SYNTAX_ERROR,
                "test/conflict.spec.ts": passing + "<<<<<<< HEAD\n=======\n>>>>>>> other\n",
                // An identifier declared twice is an error of its types to TypeScript, which emits it
                "test/twice.v8.ts": passing + "\nlet once: number = 1; let once: number = 2;\n"
            }),
            // A module of the reporter's that throws, for each of the events it can
            badReporters: makeProject("badReporters", {
                "test/a.test.js": [
                    "const { describe, it, before } = require(\"@nevware21/tripwire\");",
                    "describe(\"one\", () => {",
                    "    before(() => {});",
                    "    it(\"passes\", () => {});",
                    "    it(\"fails\", () => { throw new Error(\"failed\"); });",
                    "});",
                    "describe(\"two\", () => {",
                    "    it(\"passes too\", () => {});",
                    "});",
                    ""
                ].join("\n"),
                // The end of the run, whose type is the first of core's event types
                "at-end.js": "exports.onDone = (evt, ctx) => { if (ctx.v.type === 0) { throw new Error(\"no folder for the report\"); } };\n",
                "at-hook.js": "exports.onStart = (evt, ctx) => { if (ctx.v.hook) { throw new Error(\"the reporter fell over\"); } };\n"
            }),
            // As Mocha does: a rejection nothing handles does not end the run, and an async describe closes
            // its suite as its callback returns
            rejections: makeProject("rejections", {
                "test/a.test.ts": [
                    "import { describe, it } from \"@nevware21/tripwire\";",
                    "const pause = () => new Promise((resolve) => setTimeout(resolve, 20));",
                    "describe(\"rejected\", () => {",
                    "    it(\"handles its rejection late\", async () => {",
                    "        const late = Promise.reject(new Error(\"handled late\"));",
                    "        await pause();",
                    "        await late.catch(() => 1);",
                    "    });",
                    "    it(\"leaves one unhandled\", async () => {",
                    "        Promise.reject(new Error(\"never handled\"));",
                    "        await pause();",
                    "    });",
                    "});",
                    "describe(\"async callback\", async () => {",
                    "    it(\"is declared before the callback returns\", () => {",
                    "    });",
                    "    await Promise.resolve();",
                    "    it(\"is declared after an await, in the run's root\", () => {",
                    "    });",
                    "    Promise.reject(new Error(\"left as the files load\"));",
                    "});",
                    "describe(\"after the async callback\", () => {",
                    "    it(\"is not nested in it\", () => {",
                    "    });",
                    "});",
                    ""
                ].join("\n"),
                "test/b.test.ts": [
                    "import { after, describe, it } from \"@nevware21/tripwire\";",
                    "describe(\"next file\", () => {",
                    "    it(\"is not nested either, and leaves a rejection as the run ends\", () => {",
                    "        Promise.reject(\"left at the end\");",
                    "    });",
                    "    after(() => {",
                    "    });",
                    "});",
                    ""
                ].join("\n")
            }),
            // A run that throws still names the rejections it left
            rejectionsLoadError: makeProject("rejectionsLoadError", {
                "test/a.test.ts": [
                    "import { it } from \"@nevware21/tripwire\";",
                    "Promise.reject(new Error(\"left before a file failed to load\"));",
                    "it(\"never runs\", () => {",
                    "});",
                    ""
                ].join("\n"),
                "test/b.test.ts": "throw new Error(\"broken after a rejection\");\n"
            }),
            coverage: makeProject("coverage", {
                "package.json": "{}",
                ".tripwirerc.json": JSON.stringify({ erasedCoverageMode: "zero" })
            }),
            // Named @nevware21/tripwire, as core's own suite is, so the browser module graph uses this
            // project's small src/index.ts as the tripwire runtime instead of compiling all of core
            browser: makeProject("browser", BROWSER_FILES, BROWSER_TS_CONFIG),
            // Bare `tripwire` runs what the config file names. A comment comes first, as the docs' examples have it
            configured: makeProject("configured", {
                ".tripwirerc": "// the test files\n{ \"spec\": [ \"test/**/*.test.ts\" ] }\n",
                "test/pass.test.ts": passing
            }),
            // Errors a timer's callback throws, which nothing can catch: one while a test waits, one with none running
            uncaught: makeProject("uncaught", {
                "test/a.test.ts": [
                    "import { describe, it } from \"@nevware21/tripwire\";",
                    "interface IGone {",
                    "    gone: number;",
                    "}",
                    "declare const setTimeout: any;",
                    "const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));",
                    "const gone: IGone = { gone: 1 };",
                    "describe(\"late\", () => {",
                    "    it(\"throws in a timer\", async () => {",
                    "        setTimeout(() => {",
                    "            throw new Error(\"from a timer \" + gone.gone);",
                    "        }, 1);",
                    "        await wait(500);",
                    "    });",
                    "    it(\"still runs\", () => {",
                    "    });",
                    "    it(\"throws nothing much\", () => {",
                    "        throw null;",
                    "    });",
                    "});",
                    "setTimeout(() => {",
                    "    throw new Error(\"before the tests\");",
                    "}, 0);",
                    ""
                ].join("\n")
            }),
            empty: makeProject("empty", { "test/empty.test.ts": "export const nothing = true;\n" }),
            // A test that asks the server its run started for a page, by this machine's name and by another
            refused: makeProject("refused", {
                "test/refused.test.js": [
                    "const http = require(\"http\");",
                    "const { it, assert, getCurrentHost } = require(\"@nevware21/tripwire\");",
                    "function ask(host) {",
                    "    const url = new URL(getCurrentHost().serverMgr.server.url);",
                    "    return new Promise((resolve, reject) => {",
                    "        http.get({ host: url.hostname, port: url.port, path: \"/page\", agent: false, headers: { host: host || url.host } }, (res) => {",
                    "            res.resume();",
                    "            res.on(\"end\", () => resolve(res.statusCode));",
                    "        }).on(\"error\", reject);",
                    "    });",
                    "}",
                    "it(\"asks the server\", async () => {",
                    "    assert.equal(await ask(), 404);",
                    "    assert.equal(await ask(\"other.example.com\"), 403);",
                    "});",
                    ""
                ].join("\n")
            }),
            // Nothing installed resolves @nevware21/tripwire, so the CLI falls back to tripwire's sources
            browserNoTripwire: makeProject("browserNoTripwire", BROWSER_FILES, BROWSER_TS_CONFIG, true),
            // The watch runs are left waiting on their files, so each has a project of its own. The
            // browser one starts with a type error, so its first round has built nothing to watch.
            watchNode: makeProject("watchNode", { "test/watch.test.ts": passing }),
            watchNodeLoad: makeProject("watchNodeLoad", {
                "test/a.test.ts": WATCH_TEST,
                "test/helper.ts": WATCH_HELPER + "throw new Error(\"the helper is broken\");\n"
            }),
            watchNodeTypes: makeProject("watchNodeTypes", { "test/a.test.ts": WATCH_TEST, "test/helper.ts": WATCH_HELPER + BROKEN }),
            watchNodeSyntax: makeProject("watchNodeSyntax", { "test/a.test.ts": WATCH_TEST, "test/helper.ts": WATCH_HELPER }),
            watchNodeStrict: makeProject("watchNodeStrict", { "test/a.test.ts": WATCH_TEST, "test/helper.ts": WATCH_HELPER }, {
                compilerOptions: TS_CONFIG.compilerOptions,
                files: [ "test/helper.ts" ]
            }),
            watchNodePreload: makeProject("watchNodePreload", {
                "test/a.test.ts": WATCH_TEST,
                "test/helper.ts": WATCH_HELPER,
                "setup.js": "throw new Error(\"the setup is broken\");\n"
            }),
            watchBrowser: makeProject("watchBrowser", Object.assign({}, BROWSER_FILES, { "test/a.test.ts": BROWSER_TEST + BROKEN }), BROWSER_TS_CONFIG),
            // Here the type error is in a file the test imports, which only the error names on the first round
            watchBrowserHelper: makeProject("watchBrowserHelper", Object.assign({}, BROWSER_FILES, {
                "test/a.test.ts": BROWSER_TEST + "import { expected } from \"./helper\";\nexport const seen: number = expected;\n",
                "test/helper.ts": WATCH_HELPER + BROKEN
            }), BROWSER_TS_CONFIG),
            // A test file the tsconfig leaves out, which --strict-type-check fails before anything is built
            watchBrowserStrict: makeProject("watchBrowserStrict", BROWSER_FILES, {
                compilerOptions: TS_CONFIG.compilerOptions,
                files: [ "src/index.ts" ]
            })
        };

        // nyc output for the coverage-report command: one file, half covered
        const covered = path.join(projects.coverage, "src", "a.js");
        const data: any = {};
        data[covered] = {
            path: covered,
            statementMap: {
                0: { start: { line: 1, column: 0 }, end: { line: 1, column: 10 } },
                1: { start: { line: 2, column: 0 }, end: { line: 2, column: 10 } }
            },
            fnMap: {},
            branchMap: {},
            s: { 0: 1, 1: 0 },
            f: {},
            b: {}
        };
        write(projects.coverage, "raw/out.json", JSON.stringify(data));

        const manualReport = { summary: { total: 2, passed: 2, failed: 0, skipped: 0, pending: 0, duration: 1 } };
        const plan: Array<{ name: string, cwd: string, args: string[], report?: any, watch?: any, tty?: boolean, stubSpawn?: boolean, env?: any, execArgv?: string[] }> = [
            { name: "help", cwd: projects.pass, args: [ "--help" ] },
            { name: "noArguments", cwd: projects.pass, args: [] },
            { name: "badOption", cwd: projects.pass, args: [ "--no-such-option" ] },
            { name: "pass", cwd: projects.pass, args: [ "test/**/*.test.ts", "--type-check", "--show-files", "--require", "./setup.js" ] },
            { name: "passAgain", cwd: projects.pass, args: [ "test/**/*.test.ts", "--type-check" ] },
            { name: "isolated", cwd: projects.pass, args: [ "test/**/*.test.ts", "--isolated-transpile", "--reporter", "dot" ] },
            { name: "noGrepMatch", cwd: projects.pass, args: [ "test/**/*.test.ts", "--grep", "nothing-matches-this" ] },
            { name: "grepCase", cwd: projects.pass, args: [ "test/**/*.test.ts", "--grep", "ADDS" ] },
            { name: "grepFlags", cwd: projects.pass, args: [ "test/**/*.test.ts", "--grep", "/ADDS/i" ] },
            { name: "grepInvert", cwd: projects.pass, args: [ "test/**/*.test.ts", "--grep", "ADDS", "--invert" ] },
            { name: "xunit", cwd: projects.pass, args: [ "test/**/*.test.ts", "--reporter", "xunit" ] },
            { name: "noFiles", cwd: projects.pass, args: [ "nothing/**/*.test.ts", "--ignore", "**/skip/**" ] },
            { name: "someMatch", cwd: projects.pass, args: [ "test/**/*.test.ts", "tset/**/*.test.ts", "test/{a,b}.test.ts", "--", "--trace-uncaught" ] },
            { name: "braces", cwd: projects.pass, args: [ "test/{pass,fail}.test.ts" ] },
            { name: "nodeCoverage", cwd: projects.pass, args: [ "test/**/*.test.ts", "--coverage" ], env: { NYC_CONFIG: "" } },
            { name: "nodeCoverageNyc", cwd: projects.pass, args: [ "test/**/*.test.ts", "--coverage" ], env: { NYC_CONFIG: "{}" } },
            { name: "configured", cwd: projects.configured, args: [] },
            { name: "uncaught", cwd: projects.uncaught, args: [ "test/**/*.test.ts" ] },
            { name: "server", cwd: projects.pass, args: [ "test/**/*.test.ts", "--server", "--bind-address", "127.0.0.1" ] },
            { name: "refused", cwd: projects.refused, args: [ "test/**/*.test.js", "--bind-address", "127.0.0.1" ] },
            { name: "refusedXunit", cwd: projects.refused, args: [ "test/**/*.test.js", "--bind-address", "127.0.0.1", "--reporter", "xunit" ] },
            // Node reports the preload's rejection as the run waits for its server to start: to look a name up, as
            // for localhost, it waits on I/O, where for an address it does not wait at all
            { name: "preloadRejection", cwd: projects.pass, args: [ "test/**/*.test.ts", "--server", "--bind-address", "localhost", "--require", "./reject.js" ] },
            { name: "typedPreload", cwd: projects.pass, args: [ "test/**/*.test.ts", "--require", "./typed-setup.ts" ] },
            { name: "typedPreloadJs", cwd: projects.pass, args: [ "js/**/*.test.js", "--require", "./typed-setup.ts" ] },
            { name: "browserReporter", cwd: projects.pass, args: [ "test/**/*.test.ts", "--target", "browser", "--reporter", "./my-reporter.js" ] },
            { name: "fail", cwd: projects.fail, args: [ "test/**/*.test.ts", "--bail" ] },
            { name: "hookWarn", cwd: projects.hooks, args: [ "test/**/*.test.ts", "--no-fail-on-hook" ] },
            { name: "hookFail", cwd: projects.hooks, args: [ "test/**/*.test.ts" ] },
            { name: "typeError", cwd: projects.typeError, args: [ "test/**/*.test.ts", "--type-check" ] },
            { name: "scopeWarn", cwd: projects.scope, args: [ "test/**/*.test.ts", "--type-check" ] },
            { name: "scopeStrict", cwd: projects.scope, args: [ "test/**/*.test.ts", "--strict-type-check" ] },
            { name: "loadError", cwd: projects.loadError, args: [ "test/**/*.test.ts" ] },
            { name: "syntaxNode", cwd: projects.syntaxNode, args: [ "test/**/*.test.ts" ] },
            { name: "syntaxIsolated", cwd: projects.syntaxNode, args: [ "test/**/*.test.ts", "--isolated-transpile" ] },
            { name: "syntaxConflict", cwd: projects.syntaxNode, args: [ "test/**/*.spec.ts" ] },
            { name: "syntaxV8", cwd: projects.syntaxNode, args: [ "test/**/*.v8.ts" ] },
            { name: "reporterAtEnd", cwd: projects.badReporters, args: [ "test/**/*.test.js", "--reporter", "./at-end.js" ] },
            { name: "reporterAtEndNoServer", cwd: projects.badReporters, args: [ "test/**/*.test.js", "--reporter", "./at-end.js", "--no-server" ] },
            { name: "reporterAtHook", cwd: projects.badReporters, args: [ "test/**/*.test.js", "--reporter", "spec,./at-hook.js" ] },
            { name: "rejections", cwd: projects.rejections, args: [ "test/**/*.test.ts" ] },
            { name: "rejectionsLoadError", cwd: projects.rejectionsLoadError, args: [ "test/**/*.test.ts" ] },
            // As though Node had been started with a mode of its own for them, which the runner leaves in charge
            { name: "nodeRejectionMode", cwd: projects.pass, args: [ "test/**/*.test.ts" ], execArgv: [ "--unhandled-rejections=warn" ] },
            { name: "coverageReport", cwd: projects.coverage, args: [ "coverage-report", "--nyc-output-dir", "raw", "--coverage-reporter", "json-summary", "--erased-coverage-mode=full" ] },
            { name: "coverageReportBadMode", cwd: projects.coverage, args: [ "coverage-report", "--erased-coverage-mode", "bogus" ] },
            { name: "browserPuppeteer", cwd: projects.browser, args: [ "test/**/*.test.ts", "--target", "browser", "--type-check", "--require", "./test/setup.ts" ] },
            { name: "workerPuppeteer", cwd: projects.browser, args: [ "test/**/*.test.ts", "--target", "worker" ] },
            { name: "browserGraphThread", cwd: projects.browser, args: [ "test/**/*.test.ts", "--target", "browser", "--graph-thread" ] },
            { name: "browserManual", cwd: projects.browser, args: [ "test/**/*.test.ts", "--target", "browser", "--browser-launch", "manual" ], report: manualReport },
            { name: "browserNoServer", cwd: projects.browser, args: [ "test/**/*.test.ts", "--target", "browser", "--no-server" ] },
            { name: "browserPreloadPackage", cwd: projects.browser, args: [ "test/**/*.test.ts", "--target", "browser", "--require", "some-package" ] },
            { name: "workerPreloadMissing", cwd: projects.browser, args: [ "test/**/*.test.ts", "--target", "worker", "--require", "./missing-setup.ts" ] },
            { name: "browserNoFiles", cwd: projects.browser, args: [ "nothing/**/*.test.ts", "--target", "browser" ] },
            { name: "browserTty", cwd: projects.browser, args: [ "test/**/*.test.ts", "--target", "browser" ], tty: true },
            {
                name: "browserOpen",
                cwd: projects.browser,
                args: [ "test/**/*.test.ts", "--target", "worker", "--browser-launch", "open", "--no-server" ],
                report: manualReport,
                stubSpawn: true
            },
            { name: "watchBrowserNoServer", cwd: projects.browser, args: [ "test/**/*.test.ts", "--target", "browser", "--watch", "--no-server" ] },
            { name: "watchBrowserNoFiles", cwd: projects.browser, args: [ "nothing/**/*.test.ts", "--target", "browser", "--watch" ] },
            // Neither could a change to a file put right
            { name: "watchNodeNoFiles", cwd: projects.pass, args: [ "nothing/**/*.test.ts", "--watch", "--require", "./setup.js" ] },
            { name: "watchNodeNoPreload", cwd: projects.pass, args: [ "test/**/*.test.ts", "--watch", "--require", "./missing.js" ] },
            { name: "emptyRun", cwd: projects.empty, args: [ "test/**/*.test.ts" ] },
            { name: "noProject", cwd: projects.pass, args: [ "test/**/*.test.ts", "--type-check", "-p", "missing.json", "--slow", "50" ] },
            { name: "nodeTty", cwd: projects.pass, args: [ "test/**/*.test.ts" ], tty: true },
            // The browser target does not run tests with the runtime the CLI loads, so these can load any
            { name: "preferSource", cwd: projects.browser, args: [ "test/**/*.test.ts", "--target", "browser" ], env: { TRIPWIRE_PREFER_SOURCE: "1" } },
            { name: "noTripwireInstalled", cwd: projects.browserNoTripwire, args: [ "test/**/*.test.ts", "--target", "browser" ] },

            // Last, as the launcher leaves each of these waiting on its files once it has gone round
            {
                name: "watchNode",
                cwd: projects.watchNode,
                args: [ "test/**/*.test.ts", "--watch" ],
                watch: { edits: [ { file: "test/watch.test.ts", text: passing.replace("describe(\"passing\", () => {", "describe(\"passing\", () => {\n    it(\"was added\", () => {\n    });") } ] }
            },
            {
                // The helper's error is there as the watch starts, and only the helper is changed to mend it
                name: "watchNodeLoad",
                cwd: projects.watchNodeLoad,
                args: [ "test/**/*.test.ts", "--watch" ],
                watch: {
                    edits: [
                        { file: "test/helper.ts", text: WATCH_HELPER },
                        { file: "test/a.test.ts", text: WATCH_TEST + "throw new Error(\"broken as it was saved\");\n" },
                        { file: "test/a.test.ts", text: WATCH_TEST }
                    ]
                }
            },
            {
                name: "watchNodeTypes",
                cwd: projects.watchNodeTypes,
                args: [ "test/**/*.test.ts", "--watch", "--type-check" ],
                watch: {
                    edits: [
                        { file: "test/helper.ts", text: WATCH_HELPER },
                        { file: "test/helper.ts", text: WATCH_HELPER + BROKEN },
                        { file: "test/helper.ts", text: WATCH_HELPER }
                    ]
                }
            },
            {
                name: "watchNodeSyntax",
                cwd: projects.watchNodeSyntax,
                args: [ "test/**/*.test.ts", "--watch" ],
                watch: {
                    edits: [
                        { file: "test/helper.ts", text: WATCH_HELPER + "\nexport const more = [ 1, 2;\n" },
                        { file: "test/helper.ts", text: WATCH_HELPER }
                    ]
                }
            },
            {
                name: "watchNodeStrict",
                cwd: projects.watchNodeStrict,
                args: [ "test/**/*.test.ts", "--watch", "--type-check", "--strict-type-check" ],
                watch: { edits: [ { file: "tsconfig.json", text: JSON.stringify(TS_CONFIG) } ] }
            },
            {
                name: "watchNodePreload",
                cwd: projects.watchNodePreload,
                args: [ "test/**/*.test.ts", "--watch", "--require", "./setup.js" ],
                watch: { edits: [ { file: "setup.js", text: "console.log(\"setup mended\");\n" } ] }
            },
            {
                name: "watchBrowser",
                cwd: projects.watchBrowser,
                args: [ "test/**/*.test.ts", "--target", "browser", "--watch", "--type-check", "--require", "./test/setup.ts" ],
                watch: {
                    edits: [
                        { file: "test/a.test.ts", text: BROWSER_TEST + "export const fixed: number = 1;\n" },
                        { file: "test/a.test.ts", text: BROWSER_TEST + "throw new Error(\"broken as the page loads it\");\n" },
                        { file: "test/a.test.ts", text: BROWSER_TEST + BROKEN }
                    ]
                }
            },
            {
                name: "watchBrowserHelper",
                cwd: projects.watchBrowserHelper,
                args: [ "test/**/*.test.ts", "--target", "browser", "--watch", "--type-check" ],
                watch: { edits: [ { file: "test/helper.ts", text: WATCH_HELPER } ] }
            },
            {
                name: "watchBrowserStrict",
                cwd: projects.watchBrowserStrict,
                args: [ "test/**/*.test.ts", "--target", "browser", "--watch", "--type-check", "--strict-type-check" ],
                watch: { edits: [ { file: "tsconfig.json", text: JSON.stringify(BROWSER_TS_CONFIG) } ] }
            }
        ];

        const planFile = write(scratch, "plan.json", JSON.stringify(plan));
        const resultsFile = path.join(scratch, "results.json");

        // The steps leave promise rejections that nothing handles, as the runner reports them: an
        // --unhandled-rejections mode of the caller's, which the runner leaves in charge, would end the
        // launcher at the first, and every step after it with it. Only the whole option and its value go,
        // in either spelling Node takes and quoted as Windows' set NODE_OPTIONS="..." keeps it, so a path
        // such as ./no--unhandled-rejections.js is left as it is
        const env: NodeJS.ProcessEnv = { ...process.env };
        if (env.NODE_OPTIONS) {
            env.NODE_OPTIONS = env.NODE_OPTIONS.replace(/(^|\s)"?--unhandled[-_]rejections"?(?:=\S*|\s+\S+|)(?=\s|$)/g, "$1").trim();
        }

        await new Promise<void>((resolve, reject) => {
            execFile(process.execPath, [ LAUNCHER, RUNNER_DIR, planFile, resultsFile ], { cwd: scratch, env: env, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
                if (error || !fs.existsSync(resultsFile)) {
                    reject(new Error("The CLI launcher failed: " + (error ? error.message : "no results") + "\n" + stdout + "\n" + stderr));
                    return;
                }

                resolve();
            });
        });

        const ran: IInvocation[] = JSON.parse(fs.readFileSync(resultsFile, "utf8"));
        results = {};
        plan.forEach((step, idx) => {
            results[step.name] = ran[idx];
        });
    });

    after(() => {
        if (scratch) {
            fs.rmSync(scratch, { recursive: true, force: true });
        }
    });

    describe("usage", () => {
        it("prints the usage for --help", () => {
            assert.equal(run("help").exitCode, 0);
            assert.includes(out("help"), "tripwire [options] <glob...>");
            assert.includes(out("help"), "coverage-report [--erased-coverage-mode <zero|full|ignore>]");
        });

        it("fails with the usage when there is nothing to run, in the arguments or in a config file", () => {
            assert.equal(run("noArguments").exitCode, 1);
            assert.includes(out("noArguments"), "tripwire [options] <glob...>");
            assert.includes(err("noArguments"), "No tests to run");
        });

        it("rejects an unknown option with the usage", () => {
            assert.equal(run("badOption").exitCode, 1);
            assert.includes(err("badOption"), "--no-such-option");
            assert.includes(out("badOption"), "tripwire [options] <glob...>");
        });
    });

    describe("node target", () => {
        it("type-checks, runs and summarises a passing project", () => {
            const text = out("pass");

            assert.equal(run("pass").exitCode, 0, err("pass"));
            assert.includes(text, "setup loaded");
            assert.includes(text, "Matched 1 file(s)");
            assert.includes(text, "  - test/pass.test.ts");
            assert.includes(text, "Type-checking TypeScript project: " + path.join(projects.pass, "tsconfig.json"));
            assert.includes(text, "Type-check completed in ");
            assert.includes(text, "Compile cache: rebuilt");
            assert.includes(text, "Run summary: total=2 passed=2 failed=0");
        });

        it("reuses the compile cache, skipping a clean type-check, when nothing changed", () => {
            assert.equal(run("passAgain").exitCode, 0, err("passAgain"));
            assert.includes(out("passAgain"), "Compile cache: reused -- nothing changed, type-check skipped");
            assert.includes(out("passAgain"), "Run summary: total=2 passed=2");
        });

        it("compiles each file on its own when asked, with the chosen reporter", () => {
            assert.equal(run("isolated").exitCode, 0, err("isolated"));
            assert.includes(out("isolated"), "Compile cache: isolated");
            assert.includes(out("isolated"), "Run summary: total=2 passed=2");
        });

        it("fails a run whose --grep matches nothing", () => {
            assert.equal(run("noGrepMatch").exitCode, 1);
            assert.includes(err("noGrepMatch"), "No tests matched --grep nothing-matches-this. Check the pattern, and its case, or drop it to run the full suite.");
        });

        it("minds the case of --grep, as Mocha does, unless it is given the flag not to", () => {
            assert.equal(run("grepCase").exitCode, 1);
            assert.includes(err("grepCase"), "No tests matched --grep ADDS.");

            assert.equal(run("grepFlags").exitCode, 0, err("grepFlags"));
            assert.includes(out("grepFlags"), "1 passing");

            assert.equal(run("grepInvert").exitCode, 0, err("grepInvert"));
            assert.includes(out("grepInvert"), "2 passing", "none of them is left out");
        });

        it("writes its own lines to stderr with a reporter whose output is a document", () => {
            const text = out("xunit").trim();

            assert.equal(run("xunit").exitCode, 0, err("xunit"));
            assert.equal(text.indexOf("<"), 0, text);
            assert.equal(text.substring(text.length - 12), "</testsuite>", text);
            assert.includes(err("xunit"), "Matched 1 file(s)");
            assert.includes(err("xunit"), "Run summary: total=2 passed=2");
            assert.includes(out("passAgain"), "Matched 1 file(s)", "and to stdout again in the next run without one");
        });

        it("fails a run whose reporter throws as it ends, with its tests' results and the error", () => {
            [ "reporterAtEnd", "reporterAtEndNoServer" ].forEach((name) => {
                assert.equal(run(name).exitCode, 1, name);
                assert.includes(err(name), "no folder for the report", name);
                assert.includes(out(name) + err(name), "total=3 passed=2 failed=1", name);
            });
        });

        it("fails a run whose reporter throws at a hook, which runs its tests all the same", () => {
            assert.equal(run("reporterAtHook").exitCode, 1);
            assert.includes(out("reporterAtHook"), "Hook failures (1 hook):");
            assert.includes(err("reporterAtHook"), "the reporter fell over");
        });

        it("reports patterns that match no files as a user error", () => {
            assert.equal(run("noFiles").exitCode, 1);
            assert.includes(err("noFiles"), "No files matched: nothing/**/*.test.ts");
            assert.includes(err("noFiles"), "Files matching --ignore were excluded: **/skip/**");
        });

        it("warns of a pattern that matches nothing when others do, and says why it may not", () => {
            assert.equal(run("someMatch").exitCode, 0);
            assert.includes(out("someMatch"), "2 passing");

            const warnings = err("someMatch").split("\n").filter((line) => line.indexOf("no files matched") !== -1);
            assert.equal(warnings.length, 3);
            assert.includes(warnings[0], "Warning: no files matched tset/**/*.test.ts -- patterns are resolved relative to ");
            assert.includes(warnings[1], "Warning: no files matched test/{a,b}.test.ts -- a list in braces is not expanded: give each as a pattern of its own");
            assert.includes(warnings[2], "Warning: no files matched --trace-uncaught -- what follows a lone -- is taken as patterns, not options");

            assert.isFalse(err("pass").indexOf("no files matched") !== -1);
            assert.equal(run("braces").exitCode, 1);
            assert.includes(err("braces"), "A list in braces ({a,b}) is not expanded: give each as a pattern of its own.");
        });

        it("says that --coverage counts nothing on this target, but not when nyc runs it", () => {
            assert.equal(run("nodeCoverage").exitCode, 0);
            assert.includes(err("nodeCoverage"), "--coverage counts nothing on the node target: run it under nyc instead, as in nyc tripwire");
            assert.isFalse(err("nodeCoverageNyc").indexOf("--coverage counts nothing") !== -1);
        });

        it("runs the config file's test files when given no arguments", () => {
            assert.equal(run("configured").exitCode, 0);
            assert.includes(out("configured"), "2 passing");
        });

        it("fails the test that was running for an error nothing caught, and runs the rest", () => {
            assert.equal(run("uncaught").exitCode, 1);

            assert.includes(out("uncaught"), "Run summary: total=3 passed=1 failed=2", "a test that throws null fails too");
            assert.includes(err("uncaught"), "Uncaught error: from a timer 1");
            assert.includes(err("uncaught"), "a.test.ts:11:19", "the line of the test file, and not of the compiled code");
        });

        it("fails the run for an error nothing caught with no test running", () => {
            assert.includes(out("uncaught"), "Uncaught errors (1 error):");
            assert.includes(err("uncaught"), "1) before the tests started");
            assert.includes(err("uncaught"), "before the tests");
            assert.includes(err("uncaught"), "a.test.ts:22:11");
            assert.includes(err("uncaught"), "Run failed: 1 error that nothing caught, thrown while no test was running.");
        });

        it("runs with the embedded server when asked", () => {
            assert.equal(run("server").exitCode, 0, err("server"));
            assert.includes(out("server"), "Run summary: total=2 passed=2");
        });

        it("says which name to allow when its server refuses a request, and nothing else of the server's", () => {
            const refusal = "Refused GET /page: this server answers only to this machine's own names: it was reached as other.example.com" +
                ", which is not one -- add that name with --allowed-host";

            assert.equal(run("refused").exitCode, 0, out("refused") + err("refused"));
            assert.equal(out("refused").split(refusal).length - 1, 1, out("refused"));
            assert.equal(out("refused").indexOf("Server URL"), -1, "its address is not the run's to show");

            assert.equal(run("refusedXunit").exitCode, 0, out("refusedXunit") + err("refusedXunit"));
            assert.equal(err("refusedXunit").split(refusal).length - 1, 1, err("refusedXunit"));
            assert.equal(out("refusedXunit").indexOf("Refused "), -1, "apart from the document the reporter writes to stdout");
        });

        it("fails a run with a failing test, stopping at the first with --bail", () => {
            assert.equal(run("fail").exitCode, 1);
            assert.includes(out("fail"), "Run summary: total=3 passed=0 failed=1 skipped=2");
            assert.equal(out("fail").indexOf("the later file ran"), -1, "the suite of another file is not run either");
        });

        it("fails the run on a failing hook, and only warns about one with --no-fail-on-hook", () => {
            assert.equal(run("hookWarn").exitCode, 0, err("hookWarn"));
            assert.includes(out("hookWarn"), "1 hook failed during this run, which does not fail on it: --no-fail-on-hook is set.");

            assert.equal(run("hookFail").exitCode, 1);
            assert.includes(out("hookFail"), "Hook failures (1 hook):");
            assert.includes(err("hookFail"), "teardown broke");
            assert.includes(err("hookFail"), "Run failed: 1 hook failed. (--no-fail-on-hook only warns of it)");
        });

        it("fails the run on a type error with --type-check", () => {
            assert.equal(run("typeError").exitCode, 1);
            assert.includes(err("typeError"), "TypeScript compile failed with 1 error(s)");
            assert.includes(err("typeError"), "TS2322");
        });

        it("warns when matched files are outside the type-checked project, and fails with --strict-type-check", () => {
            assert.equal(run("scopeWarn").exitCode, 0, err("scopeWarn"));
            assert.includes(err("scopeWarn"), "Warning: ");
            assert.includes(err("scopeWarn"), "b.test.ts");

            assert.equal(run("scopeStrict").exitCode, 1);
            assert.includes(err("scopeStrict"), "Type-check scope: ");
        });

        it("re-runs with --watch when a test file changes", () => {
            const text = out("watchNode");

            assert.includes(text, "Run summary: total=2 passed=2");
            assert.includes(text, "Run summary: total=3 passed=3", "the edited file was loaded again");
            assert.equal(text.split("Watching ").length - 1, 2);
            assert.includes(text, "for changes... (Ctrl+C to stop)");
        });

        it("goes on with --watch when a file throws as it loads, and runs again once it is mended", () => {
            const text = out("watchNodeLoad");
            const failed = err("watchNodeLoad");

            assert.equal(text.split("Watching 2 file(s) for changes... (Ctrl+C to stop)").length - 1, 4, "the test and its helper, each time: " + text);
            assert.equal(text.split("Run summary: total=1 passed=1").length - 1, 2, "a run once the helper was mended, and one once the test was");
            assert.equal(failed.split("Failed to load '").length - 1, 2, failed);
            assert.includes(failed, "Error: the helper is broken");
            assert.includes(failed, path.join(projects.watchNodeLoad, "test", "helper.ts") + ":2:7", "the place in the file as it is");
            assert.includes(failed, "Error: broken as it was saved");
        });

        it("goes on with --watch when a file is saved with a syntax error, and runs again once it is mended", () => {
            const text = out("watchNodeSyntax");
            const helper = path.join(projects.watchNodeSyntax, "test", "helper.ts");

            assert.equal(text.split("Watching ").length - 1, 3, text);
            assert.equal(text.split("Run summary: total=1 passed=1").length - 1, 2, text);
            assert.includes(err("watchNodeSyntax"), helper + ":3:27\nexport const more = [ 1, 2;\n", err("watchNodeSyntax"));
        });

        it("goes on with --watch when the type-check fails, and runs again once the file at fault is mended", () => {
            const text = out("watchNodeTypes");

            assert.equal(text.split("Watching ").length - 1, 4, text);
            assert.equal(text.split("Run summary: total=1 passed=1").length - 1, 2);
            assert.equal(err("watchNodeTypes").split("TypeScript compile failed with 1 error(s)").length - 1, 2, err("watchNodeTypes"));

            // Here it is the project that is
            assert.equal(out("watchNodeStrict").split("Watching ").length - 1, 2, out("watchNodeStrict"));
            assert.equal(out("watchNodeStrict").split("Run summary: total=1 passed=1").length - 1, 1);
            assert.includes(err("watchNodeStrict"), "Type-check scope: ");
        });

        it("goes on with --watch when a preload throws, and runs once it is mended", () => {
            const text = out("watchNodePreload");

            assert.equal(text.split("Watching ").length - 1, 2, text);
            assert.includes(err("watchNodePreload"), "Failed to preload './setup.js'");
            assert.includes(text, "setup mended");
            assert.equal(text.split("Run summary: total=1 passed=1").length - 1, 1);
        });

        it("ends a --watch that no change to a file could put right", () => {
            assert.equal(run("watchNodeNoFiles").exitCode, 1);
            assert.includes(err("watchNodeNoFiles"), "No files matched: nothing/**/*.test.ts");
            assert.isFalse(out("watchNodeNoFiles").indexOf("Watching ") !== -1);

            assert.equal(run("watchNodeNoPreload").exitCode, 1);
            assert.includes(err("watchNodeNoPreload"), "Failed to preload './missing.js'");
            assert.isFalse(out("watchNodeNoPreload").indexOf("Watching ") !== -1);
        });

        it("fails a run whose files register no tests", () => {
            assert.equal(run("emptyRun").exitCode, 1);
            assert.includes(err("emptyRun"), "No tests were executed. Verify imports resolve to the same tripwire runtime and that your files register tests.");
        });

        it("warns when the project to type-check against cannot be read", () => {
            assert.equal(run("noProject").exitCode, 0, err("noProject"));
            assert.includes(err("noProject"), "the type-check covered no files: missing.json could not be read.");
            assert.includes(err("noProject"), "Use --strict-type-check to fail the run instead of warning.");
            assert.includes(out("noProject"), "Run summary: total=2 passed=2");
        });

        it("runs with the reporters writing to a terminal", () => {
            assert.equal(run("nodeTty").exitCode, 0, err("nodeTty"));
            assert.includes(out("nodeTty"), "Run summary: total=2 passed=2");
        });

        it("fails a run for a test file with a syntax error, rather than run what TypeScript makes of it", () => {
            const file = path.join(projects.syntaxNode, "test", "a.test.ts");

            [ "syntaxNode", "syntaxIsolated" ].forEach((name) => {
                const text = err(name);

                assert.equal(run(name).exitCode, 1, name);
                assert.includes(text, "Failed to load '" + file + "'\n" + file + ":7:1\n", text);
                assert.includes(text, "SyntaxError: '}' expected. (TS1005)", text);
                assert.includes(text, "to match the '{' token here: " + file + ":2:24", "the line it was opened on");
                assert.equal(out(name).indexOf("passing"), -1, name);
            });

            const conflict = path.join(projects.syntaxNode, "test", "conflict.spec.ts");
            assert.equal(run("syntaxConflict").exitCode, 1);
            assert.includes(err("syntaxConflict"), conflict + ":10:1\n<<<<<<< HEAD\n^\n\nSyntaxError: Merge conflict marker encountered. (TS1185)", err("syntaxConflict"));
        });

        it("says where a syntax error only Node finds is, in the file as it was written", () => {
            const file = path.join(projects.syntaxNode, "test", "twice.v8.ts");
            const text = err("syntaxV8");

            assert.equal(run("syntaxV8").exitCode, 1);
            assert.includes(text, "Failed to load '" + file + "'\n" + file + ":11:", text);
            assert.includes(text, "\nlet once: number = 1; let once: number = 2;\n");
            assert.includes(text, "SyntaxError: Identifier 'once' has already been declared");
        });

        it("reports a test file that throws while loading", () => {
            assert.equal(run("loadError").exitCode, 1);
            assert.includes(err("loadError"), "broken at load");
        });

        it("runs on through promise rejections nothing handles, naming them, as Mocha does", () => {
            const text = out("rejections");
            const warned = err("rejections");

            assert.equal(run("rejections").exitCode, 0, warned);
            assert.includes(text, "Run summary: total=6 passed=6 failed=0");
            assert.includes(warned, "3 promise rejections were never handled");
            assert.includes(warned, "Error: left as the files load  (reported before the tests started)", "the runner waits for the loading's own");
            assert.includes(warned, "Error: never handled  (reported during rejected > leaves one unhandled)");
            // A synchronous test's is reported with what ran on after it without waiting: here, its suite's after hook
            assert.includes(warned, "left at the end  (reported after a hook of next file)", "one the last test left, heard before the run ended");
            assert.isFalse(warned.indexOf("handled late") !== -1, "the one handled late is not named");
        });

        it("names a rejection a preload left, before a server the run starts", () => {
            const warned = err("preloadRejection");

            assert.equal(run("preloadRejection").exitCode, 0, warned);
            assert.includes(out("preloadRejection"), "Run summary: total=2 passed=2");
            assert.includes(warned, "1 promise rejection was never handled");
            assert.includes(warned, "Error: left by a preload  (reported before the tests started)");
            assert.isFalse(warned.indexOf("after the run was over") !== -1, "this run's own, not the last one's");
        });

        it("compiles a TypeScript preload with the project's tsconfig on the node target, whatever the test files are", () => {
            assert.equal(run("typedPreload").exitCode, 0, err("typedPreload"));
            assert.includes(out("typedPreload"), "typed setup loaded: 1");
            assert.includes(out("typedPreload"), "Run summary: total=2 passed=2");

            // JavaScript test files alone, which need no hook of their own
            assert.equal(run("typedPreloadJs").exitCode, 0, err("typedPreloadJs"));
            assert.includes(out("typedPreloadJs"), "typed setup loaded: 1");
            assert.includes(out("typedPreloadJs"), "Run summary: total=1 passed=1");
        });

        it("names the rejections a run left as a test file failed to load", () => {
            const warned = err("rejectionsLoadError");

            assert.equal(run("rejectionsLoadError").exitCode, 1);
            assert.includes(warned, "broken after a rejection");
            assert.includes(warned, "1 promise rejection was never handled");
            assert.includes(warned, "Error: left before a file failed to load  (reported before the tests started)");
        });

        it("runs as it always does when Node was given a mode for the rejections nothing handles", () => {
            const warned = err("nodeRejectionMode");

            assert.equal(run("nodeRejectionMode").exitCode, 0, warned);
            assert.includes(out("nodeRejectionMode"), "Run summary: total=2 passed=2");
            assert.isFalse(warned.indexOf("promise rejection") !== -1, warned);
        });

        it("closes an async describe's suite as its callback returns, as Mocha does", () => {
            const text = out("rejections");

            // Each top-level suite starts two spaces in: none is nested in the async one
            assert.includes(text, "\n  async callback\n");
            assert.includes(text, "\n  after the async callback\n");
            assert.includes(text, "\n  next file\n");
            assert.includes(text, "is declared after an await, in the run's root", "what it declares after an await runs, as in Mocha");
        });
    });

    describe("browser and worker targets", () => {
        it("type-checks, builds and runs the browser target through puppeteer", () => {
            const text = out("browserPuppeteer");

            assert.equal(run("browserPuppeteer").exitCode, 0, err("browserPuppeteer"));
            assert.includes(text, "Matched 2 file(s)");
            assert.includes(text, "Type-checking TypeScript project: " + path.join(projects.browser, "tsconfig.json"));
            assert.includes(text, "Launching browser target via Puppeteer...");
            assert.includes(text, "Module graph: ");
            assert.includes(text, "Ready to run tests after ");
            assert.includes(text, "Run summary: total=1 passed=1 failed=0");
        });

        it("fails a worker run whose page reports a failure", () => {
            assert.equal(run("workerPuppeteer").exitCode, 1);
            assert.includes(out("workerPuppeteer"), "Launching worker target via Puppeteer...");
            assert.includes(out("workerPuppeteer"), "failed=1");
        });

        it("builds the graph on the main thread when the graph thread cannot", () => {
            assert.equal(run("browserGraphThread").exitCode, 0, err("browserGraphThread"));
            assert.includes(out("browserGraphThread"), "Run summary: total=1 passed=1");
        });

        it("serves a manual launch until the page reports its results", () => {
            const text = out("browserManual");

            assert.equal(run("browserManual").exitCode, 0, err("browserManual"));
            assert.includes(text, "Launching browser target via browser UI (mode: manual, style: classic)...");
            assert.includes(text, "Ready after ");
            assert.includes(text, "Open this URL in your browser to start the run: http://127.0.0.1:");
            assert.includes(text, "Run summary: total=2 passed=2");
        });

        it("rejects running without the server, a package preload, a missing preload file and patterns matching nothing", () => {
            assert.equal(run("browserNoServer").exitCode, 1);
            assert.includes(err("browserNoServer"), "--no-server is not supported for browser target when --browser-launch is 'puppeteer'.");

            assert.equal(run("browserPreloadPackage").exitCode, 1);
            assert.includes(err("browserPreloadPackage"), "Browser/worker preload currently supports file paths only. Unsupported preload module: some-package");

            assert.equal(run("workerPreloadMissing").exitCode, 1);
            assert.includes(err("workerPreloadMissing"), "Preload file not found: " + path.join(projects.browser, "missing-setup.ts"));

            assert.equal(run("browserNoFiles").exitCode, 1);
            assert.includes(err("browserNoFiles"), "No files matched: nothing/**/*.test.ts");
        });

        it("re-runs the browser target through puppeteer as its files change, through compile failures and a file that fails to load", () => {
            const text = out("watchBrowser");

            assert.includes(text, "Matched 2 file(s)", "the preload and the test");
            assert.includes(text, "Launching browser target via Puppeteer (--watch)...");
            assert.equal(text.split("Compile failed: TypeScript compile failed with 1 error(s)").length - 1, 2, "before the fix and after breaking it again");
            assert.equal(text.split("Run summary: total=1 passed=1").length - 1, 1, "a run once it was fixed");
            assert.includes(err("watchBrowser"), "broken as the page loads it", "reported, and the watch goes on");
            assert.equal(text.split("Watching ").length - 1, 4);
        });

        it("runs the browser target again through puppeteer once the imported file a first compile failed on is mended", () => {
            const text = out("watchBrowserHelper");

            assert.equal(text.split("Compile failed: TypeScript compile failed with 1 error(s)").length - 1, 1, text);
            assert.includes(text, "test/helper.ts", "the error names the file");
            // The test file alone, which nothing changes, was all a first round that built nothing watched
            assert.isFalse(text.indexOf("Watching 1 file(s)") !== -1, "the files the error names are watched too: " + text);
            assert.equal(text.split("Run summary: total=1 passed=1").length - 1, 1, "a run once the helper was mended");
            assert.equal(text.split("Watching ").length - 1, 2, text);
        });

        it("runs the browser target again through puppeteer once the tsconfig a strict scope check failed on is mended", () => {
            const text = out("watchBrowserStrict");

            assert.equal(text.split("Compile failed: Type-check scope: ").length - 1, 1, text);
            // The first round's file list, which only a build dropped, failed the next round the same way
            assert.equal(text.split("Run summary: total=1 passed=1").length - 1, 1, "a run once the tsconfig was mended: " + text);
            assert.equal(text.split("Watching ").length - 1, 2, text);
        });

        it("rejects a watch without the server, or with patterns matching nothing", () => {
            assert.equal(run("watchBrowserNoServer").exitCode, 1);
            assert.includes(err("watchBrowserNoServer"), "--no-server is not supported for browser target when --browser-launch is 'puppeteer'.");

            assert.equal(run("watchBrowserNoFiles").exitCode, 1);
            assert.includes(err("watchBrowserNoFiles"), "No files matched: nothing/**/*.test.ts");
        });

        it("opens the system browser for an open launch, keeping the server it needs", () => {
            const invocation = run("browserOpen");

            assert.equal(invocation.exitCode, 0, err("browserOpen"));
            assert.includes(err("browserOpen"), "Ignoring --no-server because --browser-launch open requires the server to be running.");
            assert.includes(out("browserOpen"), "Launching worker target via browser UI (mode: open, style: classic)...");
            assert.includes(out("browserOpen"), "Opening browser via OS default handler...");
            assert.equal(invocation.spawned.length, 1);
            assert.includes(invocation.spawned[0].join(" "), "/__tripwire__/worker");
            assert.includes(out("browserOpen"), "Run summary: total=2 passed=2");
        });

        it("loads tripwire from the project's own sources when asked to prefer them", () => {
            assert.equal(run("preferSource").exitCode, 0, err("preferSource"));
            assert.includes(out("preferSource"), "Run summary: total=1 passed=1");
        });

        it("falls back to tripwire's sources when the project has none installed", () => {
            assert.equal(run("noTripwireInstalled").exitCode, 0, err("noTripwireInstalled"));
            assert.includes(out("noTripwireInstalled"), "Run summary: total=1 passed=1");
        });

        it("runs with progress output when stdout is a terminal", () => {
            assert.equal(run("browserTty").exitCode, 0, err("browserTty"));
            assert.includes(out("browserTty"), "Run summary: total=1 passed=1");
        });

        it("rejects a custom reporter module for the browser target", () => {
            assert.equal(run("browserReporter").exitCode, 1);
            assert.includes(err("browserReporter"), "Custom reporter module './my-reporter.js' is not supported for the browser target.");
        });
    });

    describe("coverage-report", () => {
        it("reprints the nyc report with the erased coverage mode applied", () => {
            assert.equal(run("coverageReport").exitCode, 0, err("coverageReport"));

            const summary = JSON.parse(fs.readFileSync(path.join(projects.coverage, "coverage", "coverage-summary.json"), "utf8"));
            assert.equal(summary.total.statements.pct, 50);
        });

        it("rejects an unknown erased coverage mode", () => {
            assert.equal(run("coverageReportBadMode").exitCode, 1);
            assert.includes(err("coverageReportBadMode"), "Invalid --erased-coverage-mode 'bogus'. Expected zero, full, or ignore.");
        });
    });
});
