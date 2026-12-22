/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import "../support/textImports";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { replaceAnsi } from "@nevware21/chromacon";
import { assert } from "@nevware21/tripwire";
import { _createBrowserWorkerModuleGraph } from "../../../src/execute/execute";

const TS_CONFIG = {
    compilerOptions: { target: "es2018", module: "commonjs", esModuleInterop: true, skipLibCheck: true, types: [] as string[], lib: [ "es2018" ] },
    include: [ "src/**/*.ts", "test/**/*.ts" ]
};

function id(file: string): string {
    return path.resolve(file).split(path.sep).join("/");
}

function decodeInlineMap(source: string): any {
    const parts = source.split("sourceMappingURL=data:application/json;base64,");

    return parts.length === 2 ? JSON.parse(Buffer.from(parts[1].trim(), "base64").toString("utf8")) : null;
}

/**
 * Building the module graph the browser and worker targets run: every module reachable from the test
 * entries, compiled, with each require pointed at the module's id, and the url each one is served at.
 *
 * The fixture project is named @nevware21/tripwire, the way core's own suite is, so its own small
 * src/index.ts stands in for the tripwire runtime the graph always includes.
 */
describe("execute module graph", function () {
    // Each graph compiles the fixture through a TypeScript program
    this.timeout(60000);

    let scratch: string;
    let project: string;
    let logs: string[];
    let orgLog: typeof console.log;

    function write(dir: string, name: string, text: string): string {
        const file = path.join(dir, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text, "utf8");

        return file;
    }

    function graphFor(entries: string[], parsed?: any) {
        return _createBrowserWorkerModuleGraph(entries.map((name) => path.join(project, name)), project, parsed || {});
    }

    /** The module a test file is given, as its text, with nothing said of what it requires. */
    function moduleFor(name: string, text: string): string {
        write(project, name, "declare const require: any;\n" + text);

        return graphFor([ name ]).modules[id(path.join(project, name))];
    }

    /** What loading a module of its own, such as a stand-in, does. */
    function load(source: string): any {
        const module: any = { exports: {} };
        new Function("module", "exports", source)(module, module.exports);

        return module.exports;
    }

    before(() => {
        scratch = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-module-graph-"));
        project = path.join(scratch, "project");

        write(project, "package.json", JSON.stringify({ name: "@nevware21/tripwire", version: "1.0.0" }));
        write(project, "tsconfig.json", JSON.stringify(TS_CONFIG));
        write(project, "src/index.ts", "import { EOL } from \"os\";\nexport const eol: string = EOL;\nexport function describe(name: string, fn: () => void): void {\n    fn();\n}\n");
        write(project, "src/helper.ts", "import { red } from \"@nevware21/chromacon\";\nexport function warn(text: string): string {\n    return red(text);\n}\n");
        write(project, "src/unused.ts", "export const unused = 1;\n");
        write(project, "src/data.json", "{ \"answer\": 42 }");
        write(project, "test/a.test.ts", [
            "import { describe } from \"@nevware21/tripwire\";",
            "import { warn } from \"../src/helper\";",
            "declare const require: any;",
            "const data = require(\"../src/data.json\");",
            "const vendor = require(\"vendor-pkg\");",
            "const thing = require(\"modpkg\");",
            "describe(\"a\", () => warn(String(data.answer) + vendor + thing.thing));",
            ""
        ].join("\n"));

        // A vendor package whose source map stays a separate file, served from disk
        write(project, "node_modules/vendor-pkg/package.json", JSON.stringify({ name: "vendor-pkg", version: "2.0.0", main: "index.js" }));
        write(project, "node_modules/vendor-pkg/index.js", "module.exports = require(\"./lib\");\n");
        write(project, "node_modules/vendor-pkg/lib.js", "module.exports = \"vendor\";\n//# sourceMappingURL=lib.js.map");
        write(project, "node_modules/vendor-pkg/lib.js.map", JSON.stringify({ version: 3, sources: [ "lib.ts" ], names: [], mappings: "AAAA" }));

        // A package shipping its build/es5/mod output, whose map is pointed back at its TypeScript sources
        write(project, "node_modules/modpkg/package.json", JSON.stringify({ name: "modpkg", version: "1.0.0", main: "build/es5/mod/thing.js" }));
        write(project, "node_modules/modpkg/build/es5/mod/thing.js", "exports.thing = 1;\n//# sourceMappingURL=thing.js.map");
        write(project, "node_modules/modpkg/build/es5/mod/thing.js.map", JSON.stringify({ version: 3, sources: [ "thing.js" ], names: [], mappings: "AAAA" }));
        write(project, "node_modules/modpkg/src/thing.ts", "export const thing = 1;\n");
    });

    after(() => {
        fs.rmSync(scratch, { recursive: true, force: true });
    });

    beforeEach(() => {
        logs = [];
        orgLog = console.log;
        console.log = (...args: any[]) => {
            logs.push(replaceAnsi(args.join(" "), ""));
        };
    });

    afterEach(() => {
        console.log = orgLog;
    });

    describe("a project's modules", () => {
        let graph: ReturnType<typeof graphFor>;

        before(() => {
            const orgWrite = console.log;
            console.log = () => {};
            try {
                graph = graphFor([ "test/a.test.ts" ]);
            } finally {
                console.log = orgWrite;
            }
        });

        it("starts from the test entries and the tripwire runtime", () => {
            assert.deepEqual(graph.entryIds, [ id(path.join(project, "test/a.test.ts")) ]);
            assert.equal(graph.tripwireModuleId, id(path.join(project, "src/index.ts")));
            assert.deepEqual(graph.coverageOnlyIds, []);
        });

        it("compiles each TypeScript module and points its requires at the module ids", () => {
            const entry = graph.modules[id(path.join(project, "test/a.test.ts"))];

            assert.includes(entry, "require(\"" + graph.tripwireModuleId + "\")");
            assert.includes(entry, "require(\"" + id(path.join(project, "src/helper.ts")) + "\")");
            assert.includes(entry, "require(\"" + id(path.join(project, "src/data.json")) + "\")");
            assert.includes(entry, "require(\"" + id(path.join(project, "node_modules/vendor-pkg/index.js")) + "\")");
            assert.isFalse(entry.indexOf("sourceMappingURL=data:") !== -1, "no source map unless asked for");
        });

        it("gives the os module a browser shim and chromacon its browser build", () => {
            const runtime = graph.modules[graph.tripwireModuleId];
            const helper = graph.modules[id(path.join(project, "src/helper.ts"))];
            const chromaconId = Object.keys(graph.modules).filter((moduleId) => /\/chromacon\.js$/.test(moduleId))[0];

            assert.includes(runtime, "require(\"/__tripwire__/browser/os-shim.js\")");
            assert.includes(graph.modules["/__tripwire__/browser/os-shim.js"], "EOL: '\\n'");
            assert.isString(chromaconId, "the browser build of chromacon is in the graph");
            assert.includes(helper, "require(\"" + chromaconId + "\")");
            assert.equal(graph.moduleUrls[chromaconId].indexOf("/node_modules/@nevware21/chromacon/"), 0);
        });

        it("wraps a JSON module as a CommonJS export", () => {
            assert.equal(graph.modules[id(path.join(project, "src/data.json"))], "module.exports = { \"answer\": 42 };");
        });

        it("serves each module at a url mirroring its path, as JavaScript", () => {
            assert.equal(graph.moduleUrls[id(path.join(project, "test/a.test.ts"))], "/test/a.test.js");
            assert.equal(graph.moduleUrls[graph.tripwireModuleId], "/src/index.js");
            assert.equal(graph.moduleUrls[id(path.join(project, "src/data.json"))], "/src/data.json");
            assert.equal(graph.moduleUrls[id(path.join(project, "node_modules/vendor-pkg/lib.js"))], "/node_modules/vendor-pkg/lib.js");
            assert.equal(graph.moduleUrls["/__tripwire__/browser/os-shim.js"], "/__tripwire__/browser/os-shim.js");
        });

        it("serves a vendor module's separate source map from disk", () => {
            assert.equal(graph.rawAssets["/node_modules/vendor-pkg/lib.js.map"], id(path.join(project, "node_modules/vendor-pkg/lib.js.map")));
            assert.includes(graph.modules[id(path.join(project, "node_modules/vendor-pkg/lib.js"))], "//# sourceMappingURL=lib.js.map");
        });

        it("points a build/es5/mod source map back at the package's TypeScript sources", () => {
            const thing = graph.modules[id(path.join(project, "node_modules/modpkg/build/es5/mod/thing.js"))];
            const map = decodeInlineMap(thing);

            assert.isObject(map, "the map is inlined");
            assert.deepEqual(map.sources, [ "/node_modules/modpkg/src/thing.ts" ]);
            assert.deepEqual(map.sourcesContent, [ "export const thing = 1;\n" ]);
            assert.equal(map.sourceRoot, "");
        });

        it("reports the size of the graph it built", () => {
            assert.isTrue(graph.elapsedMs >= 0);
        });
    });

    describe("options", () => {
        it("adds the project's other sources for coverage, with source maps", () => {
            const graph = graphFor([ "test/a.test.ts" ], { coverage: true, coverageSrc: [ "src/**/*.ts" ] });

            assert.isTrue(graph.coverageOnlyIds.indexOf(id(path.join(project, "src/unused.ts"))) !== -1, "a source nothing imports is included");
            assert.isObject(decodeInlineMap(graph.modules[id(path.join(project, "src/unused.ts"))]));
            assert.includes(logs.join("\n"), "Module graph: ");
        });

        it("adds source maps for an interactive launch, but not for puppeteer", () => {
            const entry = id(path.join(project, "test/a.test.ts"));

            assert.isObject(decodeInlineMap(graphFor([ "test/a.test.ts" ], { sourceMaps: true, browserLaunch: "open" }).modules[entry]));
            assert.isNull(decodeInlineMap(graphFor([ "test/a.test.ts" ], { sourceMaps: true, browserLaunch: "puppeteer" }).modules[entry]));
        });
    });

    describe("modules from outside the project", () => {
        it("serves a package outside the project under its name and version", () => {
            write(scratch, "outside/pkg/package.json", JSON.stringify({ name: "outside-pkg", version: "3.0.0" }));
            write(scratch, "outside/pkg/lib/util.js", "module.exports = 3;\n");
            write(project, "test/outside.test.ts", "declare const require: any;\nexport const value = require(\"../../outside/pkg/lib/util\");\n");

            const graph = graphFor([ "test/outside.test.ts" ]);

            assert.equal(graph.moduleUrls[id(path.join(scratch, "outside/pkg/lib/util.js"))], "/__tripwire__/vendor/outside-pkg@3.0.0/lib/util.js");
        });

        it("numbers a file that belongs to no package", function () {
            for (let dir = scratch; ; dir = path.dirname(dir)) {
                if (fs.existsSync(path.join(dir, "package.json"))) {
                    // A package above the temp folder would claim the file
                    this.skip();
                }

                if (path.dirname(dir) === dir) {
                    break;
                }
            }

            write(scratch, "loose/loose.js", "module.exports = 4;\n");
            write(project, "test/loose.test.ts", "declare const require: any;\nexport const value = require(\"../../loose/loose\");\n");

            const graph = graphFor([ "test/loose.test.ts" ]);

            assert.equal(graph.moduleUrls[id(path.join(scratch, "loose/loose.js"))], "/__tripwire__/vendor/_unpackaged/0/loose.js");
        });
    });

    describe("modules a browser cannot load", () => {
        it("leaves the require of one of Node's own modules as it is written", () => {
            const guarded = moduleFor("test/builtin.test.ts", "let fs: any;\ntry {\n    fs = require(\"node:fs\");\n} catch (e) {\n}\nexport const exists = !!fs;\n");

            assert.includes(guarded, "require(\"node:fs\")");
        });

        it("leaves the require of a module that is not there as it is written", () => {
            assert.includes(moduleFor("test/missing.test.ts", "export const gone = () => require(\"./not-here\");\n"), "require(\"./not-here\")");
            assert.includes(moduleFor("test/notInstalled.test.ts", "export const gone = () => require(\"not-installed\");\n"), "require(\"not-installed\")");
        });

        it("takes no notice of a require that is only in a string", () => {
            assert.includes(moduleFor("test/text.test.ts", "export const text = \"as in require('./gone')\";\n"), "require('./gone')");
        });

        it("takes no notice of a method or another function whose name ends with require", () => {
            const source = moduleFor("test/methods.test.ts", "declare const loader: any, $require: any;\n" +
                "export const all = [ loader.require(\"os\"), $require(\"os\"), { ...require(\"../src/data.json\") },require(\"os\") ];\n");

            assert.includes(source, "loader.require(\"os\"), $require(\"os\")", "what each is passed is its own affair");
            assert.includes(source, "require(" + JSON.stringify(id(path.join(project, "src/data.json"))) + ")", "a spread is no method");
            assert.isFalse(/[^.$]require\("os"\)/.test(source), "the module's own require is pointed at the module");
        });

        it("gives a native addon a module that says what it is when it is loaded", () => {
            write(project, "test/addon.node", "not really native");
            write(project, "test/native.test.ts", "declare const require: any;\nexport const addon = () => require(\"./addon.node\");\n");

            const addon = graphFor([ "test/native.test.ts" ]).modules[id(path.join(project, "test/addon.node"))];

            assert.throws(() => load(addon), "A native module (addon.node) cannot be loaded in a browser or a worker: run what needs it with --target node");
        });
    });

    describe("what a package gives a browser", () => {
        const VALUE = "exports.value = require(\"dep\");\n";

        // The module a test file's require("<spec>") is given, by its path in node_modules
        function given(spec: string): string {
            write(project, "test/given.test.ts", "declare const require: any;\nexport const value = require(\"" + spec + "\");\n");

            const graph = graphFor([ "test/given.test.ts" ]);
            const required = /value = require\("([^"]+)"\)/.exec(graph.modules[id(path.join(project, "test/given.test.ts"))])[1];
            const modules = id(path.join(project, "node_modules")) + "/";

            return required.indexOf(modules) === 0 ? required.substring(modules.length) : required;
        }

        function writePackage(name: string, json: any, files: { [name: string]: string }): void {
            write(project, "node_modules/" + name + "/package.json", JSON.stringify({ name: name, version: "1.0.0", ...json }));
            Object.keys(files).forEach((file) => write(project, "node_modules/" + name + "/" + file, files[file]));
        }

        it("the file its browser field names", () => {
            writePackage("main-field", { main: "node.js", browser: "browser.js" }, { "node.js": "", "browser.js": "" });
            writePackage("bare-field", { main: "lib/node", browser: "lib/browser" }, { "lib/node.js": "", "lib/browser.js": "" });

            assert.equal(given("main-field"), "main-field/browser.js");
            assert.equal(given("main-field/node.js"), "main-field/node.js", "the field is of the package's main file alone");
            assert.equal(given("bare-field"), "bare-field/lib/browser.js");
        });

        it("the file its browser map has in place of another, or nothing", () => {
            writePackage("map-field", { main: "index.js", browser: { "./index.js": "./web.js", "./lib/native.js": false, fs: false } }, {
                "index.js": "",
                "web.js": "exports.fs = require(\"fs\");\n",
                "lib/native.js": ""
            });

            assert.equal(given("map-field"), "map-field/web.js");
            assert.equal(given("map-field/lib/native"), "/__tripwire__/browser/empty.js");

            const graph = graphFor([ "test/given.test.ts" ]);
            assert.isUndefined(graph.modules[id(path.join(project, "node_modules/map-field/lib/native.js"))]);
            assert.deepEqual(load(graph.modules["/__tripwire__/browser/empty.js"]), {});
        });

        it("what its browser map has in place of a module it requires", () => {
            writePackage("maps-fs", { main: "index.js", browser: { fs: false, dep: "./own-dep.js", other: "main-field" } }, {
                "index.js": VALUE + "exports.fs = require(\"fs\");\nexports.other = require(\"other\");\n",
                "own-dep.js": ""
            });
            writePackage("main-field", { main: "node.js", browser: "browser.js" }, { "node.js": "", "browser.js": "" });
            given("maps-fs");

            const source = graphFor([ "test/given.test.ts" ]).modules[id(path.join(project, "node_modules/maps-fs/index.js"))];
            assert.includes(source, "exports.value = require(\"" + id(path.join(project, "node_modules/maps-fs/own-dep.js")) + "\")");
            assert.includes(source, "exports.fs = require(\"/__tripwire__/browser/empty.js\")");
            assert.includes(source, "exports.other = require(\"" + id(path.join(project, "node_modules/main-field")));
        });

        it("the browser condition of its exports, where there is one", () => {
            writePackage("conditions", {
                exports: {
                    ".": { node: "./node.js", browser: { require: "./web.cjs", default: "./web.mjs" }, default: "./node.js" },
                    "./part": { browser: [ "./part-web.js" ], default: "./part.js" },
                    "./deep/*": { browser: "./web/*.js", default: "./lib/*.js" },
                    "./plain": "./plain.js"
                }
            }, { "node.js": "", "web.cjs": "", "web.mjs": "export default 1;\n", "part.js": "", "part-web.js": "", "web/a.js": "", "lib/a.js": "", "plain.js": "" });

            assert.equal(given("conditions"), "conditions/web.cjs");
            assert.equal(given("conditions/part"), "conditions/part-web.js");
            assert.equal(given("conditions/deep/a"), "conditions/web/a.js");
            assert.equal(given("conditions/plain"), "conditions/plain.js");
        });

        it("the browser condition of exports that are the package's alone: a path, a list or conditions", () => {
            const files = { "node.js": "", "web.js": "" };
            writePackage("path-exports", { main: "node.js", exports: "./web.js" }, files);
            writePackage("list-exports", { exports: [ { browser: "./web.js" }, "./node.js" ] }, files);
            writePackage("condition-exports", { exports: { node: "./node.js", browser: "./web.js", default: "./node.js" } }, files);

            assert.equal(given("path-exports"), "path-exports/web.js");
            assert.equal(given("list-exports"), "list-exports/web.js", "where Node, which has no browser condition, loads node.js");
            assert.equal(given("condition-exports"), "condition-exports/web.js");
        });

        it("a script rather than an ES module: its CDN build, or else the file Node loads", () => {
            const files = { "node.js": "", "web.js": "import \"./other.js\";\nexport { a } from \"./a.js\";\n", "cdn.js": "" };
            writePackage("cdn-build", { main: "node.js", browser: "web.js", jsdelivr: "cdn.js" }, files);
            writePackage("unpkg-build", { main: "node.js", browser: "web.js", unpkg: "./cdn.js" }, files);
            writePackage("only-modules", { main: "node.js", browser: "web.js" }, files);
            writePackage("mapped-module", { main: "node.js", browser: { "./node.js": "./web.js" } }, files);

            assert.equal(given("cdn-build"), "cdn-build/cdn.js");
            assert.equal(given("unpkg-build"), "unpkg-build/cdn.js");
            assert.equal(given("only-modules"), "only-modules/node.js");
            assert.equal(given("mapped-module"), "mapped-module/node.js");
        });

        it("a package that stands in for one of Node's own modules", () => {
            writePackage("events", { main: "events.js" }, { "events.js": "" });

            assert.equal(given("events"), "events/events.js");
            assert.equal(given("node:events"), "events/events.js");
        });

        it("the file Node loads when the package says nothing of a browser, or what it says cannot be read", () => {
            writePackage("nothing-said", { main: "node.js" }, { "node.js": "" });
            writePackage("gone", { main: "node.js", browser: "not-there.js" }, { "node.js": "" });
            writePackage("no-browser", { exports: { ".": { require: "./node.js" } } }, { "node.js": "" });

            assert.equal(given("nothing-said"), "nothing-said/node.js");
            assert.equal(given("gone"), "gone/node.js");
            assert.equal(given("no-browser"), "no-browser/node.js");
        });
    });
});
