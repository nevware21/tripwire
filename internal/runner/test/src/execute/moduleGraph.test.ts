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
import { _isUserError } from "../../../src/internal/userError";

const TS_CONFIG = {
    compilerOptions: { target: "es2018", module: "commonjs", esModuleInterop: true, skipLibCheck: true, types: [] as string[], lib: [ "es2018" ] },
    include: [ "src/**/*.ts", "test/**/*.ts" ]
};

// Its syntax error is on line 3
const BROKEN = "export const broken = [\n    1,\n    2;\n";

function id(file: string): string {
    return path.resolve(file).split(path.sep).join("/");
}

function decodeInlineMap(source: string): any {
    const parts = source.split("sourceMappingURL=data:application/json;base64,");

    return parts.length === 2 ? JSON.parse(Buffer.from(parts[1].trim(), "base64").toString("utf8")) : null;
}

/**
 * Building the module graph the browser and worker targets run: every module reachable from the test
 * entries, compiled, with the id of each module it requires, and the url each one is served at.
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

    /** The modules a test file requires, by the names it has them by, for its text with nothing said of them. */
    function requiresFor(name: string, text: string): Record<string, string> {
        write(project, name, "declare const require: any;\n" + text);

        return graphFor([ name ]).requires[id(path.join(project, name))];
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
        write(project, "broken/unused.ts", BROKEN);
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

        it("compiles each TypeScript module, and says which module each it requires is", () => {
            const entryId = id(path.join(project, "test/a.test.ts"));
            const entry = graph.modules[entryId];

            assert.deepEqual(graph.requires[entryId], {
                "@nevware21/tripwire": graph.tripwireModuleId,
                "../src/helper": id(path.join(project, "src/helper.ts")),
                "../src/data.json": id(path.join(project, "src/data.json")),
                "vendor-pkg": id(path.join(project, "node_modules/vendor-pkg/index.js")),
                "modpkg": id(path.join(project, "node_modules/modpkg/build/es5/mod/thing.js"))
            });
            assert.includes(entry, "require(\"../src/helper\")", "its own text is as it was compiled");
            assert.isFalse(entry.indexOf("sourceMappingURL=data:") !== -1, "no source map unless asked for");
        });

        it("gives the os module a browser shim and chromacon its browser build", () => {
            const helper = graph.requires[id(path.join(project, "src/helper.ts"))];
            const chromaconId = Object.keys(graph.modules).filter((moduleId) => /\/chromacon\.js$/.test(moduleId))[0];

            assert.deepEqual(graph.requires[graph.tripwireModuleId], { os: "/__tripwire__/browser/os-shim.js" });
            assert.includes(graph.modules["/__tripwire__/browser/os-shim.js"], "EOL: '\\n'");
            assert.isString(chromaconId, "the browser build of chromacon is in the graph");
            assert.deepEqual(helper, { "@nevware21/chromacon": chromaconId });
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

    describe("a file with a syntax error", () => {
        it("stops a run whose tests need it, naming the file and the line", () => {
            const broken = write(project, "test/broken.ts", BROKEN);
            write(project, "test/needsBroken.test.ts", "import { broken } from \"./broken\";\nexport const seen = broken;\n");

            let error: any;
            try {
                graphFor([ "test/needsBroken.test.ts" ]);
            } catch (e) {
                error = e;
            }

            assert.isTrue(_isUserError(error), "" + error);
            assert.includes(error.message, "Failed to load '" + broken + "'\n" + broken + ":3:6\n    2;\n     ^\n\nSyntaxError: ");
        });

        it("is left out of the coverage, and named, when none of the tests needs it", () => {
            const orgWarn = console.warn;
            const warned: string[] = [];
            const broken = path.join(project, "broken/unused.ts");
            console.warn = (...args: any[]) => {
                warned.push(replaceAnsi(args.join(" "), ""));
            };

            let graph: ReturnType<typeof graphFor>;
            try {
                graph = graphFor([ "test/a.test.ts" ], { coverage: true, coverageSrc: [ "src/**/*.ts", "broken/**/*.ts" ] });
            } finally {
                console.warn = orgWarn;
            }

            assert.isUndefined(graph.modules[id(broken)]);
            assert.equal(graph.coverageOnlyIds.indexOf(id(broken)), -1);
            assert.isTrue(graph.coverageOnlyIds.indexOf(id(path.join(project, "src/unused.ts"))) !== -1, "the others are counted");
            assert.equal(warned.length, 1);
            assert.includes(warned[0], "Left out of the coverage: Failed to load '" + broken + "'\n" + broken + ":3:6");
        });
    });

    describe("the tripwire module", () => {
        // In a project that is not tripwire's own, whose graph would otherwise start from its sources
        function tripwireOf(name: string): string {
            const other = path.join(scratch, name);
            write(other, "tsconfig.json", JSON.stringify(TS_CONFIG));
            write(other, "node_modules/@nevware21/tripwire/package.json", JSON.stringify({ name: "@nevware21/tripwire", version: "1.0.0", main: "main.js" }));
            write(other, "node_modules/@nevware21/tripwire/main.js", "exports.it = function () {};\n");
            const test = write(other, "test/a.test.js", "require(\"@nevware21/tripwire\").it();\n");

            return _createBrowserWorkerModuleGraph([ test ], other, {} as any).tripwireModuleId;
        }

        it("is never a project's own src/index.ts, or core/src/index.ts", () => {
            const other = path.join(scratch, "other");
            write(other, "package.json", JSON.stringify({ name: "other", version: "1.0.0" }));
            write(other, "src/index.ts", "export const own = 1;\n");
            write(other, "core/package.json", JSON.stringify({ name: "other-core", version: "1.0.0" }));
            write(other, "core/src/index.ts", "export const own = 2;\n");
            write(other, "core/dist/es5/main/tripwire.js", "exports.own = 3;\n");

            assert.isFalse(tripwireOf("other").indexOf(id(path.join(other, "src"))) === 0);
            assert.isFalse(tripwireOf("other").indexOf(id(path.join(other, "core"))) === 0);

            // Nor with no package.json beside it
            fs.unlinkSync(path.join(other, "core/package.json"));
            fs.unlinkSync(path.join(other, "package.json"));
            assert.isFalse(tripwireOf("other").indexOf(id(path.join(other, "src"))) === 0);
            assert.isFalse(tripwireOf("other").indexOf(id(path.join(other, "core"))) === 0);
        });

        it("is that of tripwire's own repository, run from its root", () => {
            const repo = path.join(scratch, "repo");
            write(repo, "package.json", JSON.stringify({ name: "monorepo", version: "1.0.0" }));
            write(repo, "core/package.json", JSON.stringify({ name: "@nevware21/tripwire", version: "1.0.0" }));
            write(repo, "core/src/index.ts", "export function it() {}\n");

            assert.equal(tripwireOf("repo"), id(path.join(repo, "core/src/index.ts")));
        });

        it("is the one built in tripwire's own folder when there are no sources there, and none is installed", () => {
            const built = path.join(scratch, "built");
            // Its real path, as Node resolves it (on macOS the temp folder is a link)
            const main = fs.realpathSync(write(built, "core/dist/es5/main/tripwire.js", "exports.it = function () {};\n"));
            const test = write(built, "test/a.test.js", "require(\"@nevware21/tripwire\").it();\n");
            write(built, "core/package.json", JSON.stringify({ name: "@nevware21/tripwire", version: "1.0.0" }));

            const graph = _createBrowserWorkerModuleGraph([ test ], built, {} as any);

            assert.equal(graph.tripwireModuleId, id(main));
            assert.deepEqual(graph.requires[id(test)], { "@nevware21/tripwire": id(main) }, "and is what the test has by the package's name");
        });

        it("is a user error, saying how to install it, when tripwire's own folder has neither", () => {
            const bare = path.join(scratch, "bare");
            const test = write(bare, "test/a.test.js", "require(\"@nevware21/tripwire\").it();\n");
            write(bare, "core/package.json", JSON.stringify({ name: "@nevware21/tripwire", version: "1.0.0" }));

            let error: any;
            try {
                _createBrowserWorkerModuleGraph([ test ], bare, {} as any);
            } catch (e) {
                error = e;
            }

            assert.isTrue(_isUserError(error), "" + error);
            assert.includes(error.message, "Unable to resolve tripwire module for browser/worker target from '" + bare + "'. Cannot find module '");
            assert.deepEqual(error.__tripwireUserErrorHints, [ "npm install --save-dev @nevware21/tripwire" ]);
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
        it("has nothing for the require of one of Node's own modules", () => {
            assert.deepEqual(requiresFor("test/builtin.test.ts", "let fs: any;\ntry {\n    fs = require(\"node:fs\");\n} catch (e) {\n}\nexport const exists = !!fs;\n"), {});
        });

        it("has nothing for the require of a module that is not there", () => {
            assert.deepEqual(requiresFor("test/missing.test.ts", "export const gone = () => require(\"./not-here\");\n"), {});
            assert.deepEqual(requiresFor("test/notInstalled.test.ts", "export const gone = () => require(\"not-installed\");\n"), {});
        });

        it("takes no notice of a method or another function whose name ends with require", () => {
            const dataId = id(path.join(project, "src/data.json"));

            assert.deepEqual(requiresFor("test/methods.test.ts", "declare const loader: any, $require: any;\n" +
                "export const all = [ loader.require(\"os\"), $require(\"os\"), { ...require(\"../src/data.json\") } ];\n"),
            { "../src/data.json": dataId }, "what each is passed is its own affair, and a spread is no method");
            assert.deepEqual(requiresFor("test/listed.test.ts", "export const all = [ 1,require(\"os\") ];\n"), { os: "/__tripwire__/browser/os-shim.js" });
        });

        it("leaves the text of a string, a template and a comment that has a require in it as it is", () => {
            write(project, "test/text.test.ts", [
                "import { warn } from \"../src/helper\";",
                "export const quoted = \"as in require('../src/helper')\";",
                "export const template = `const { warn } = require(\"../src/helper\");`;",
                "export const gone = 'require(\"./gone\")';",
                "warn(quoted); // require(\"../src/helper\")",
                ""
            ].join("\n"));

            const graph = graphFor([ "test/text.test.ts" ]);
            const source = graph.modules[id(path.join(project, "test/text.test.ts"))];

            assert.includes(source, "\"as in require('../src/helper')\"");
            assert.includes(source, "`const { warn } = require(\"../src/helper\");`");
            assert.includes(source, "'require(\"./gone\")'");
            assert.includes(source, "// require(\"../src/helper\")");
            assert.equal(source.indexOf(id(project)), -1, "where the project is, is in none of them");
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
            const required = graph.requires[id(path.join(project, "test/given.test.ts"))][spec];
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

            const requires = graphFor([ "test/given.test.ts" ]).requires[id(path.join(project, "node_modules/maps-fs/index.js"))];
            assert.equal(requires.dep, id(path.join(project, "node_modules/maps-fs/own-dep.js")));
            assert.equal(requires.fs, "/__tripwire__/browser/empty.js");
            assert.equal(requires.other.indexOf(id(path.join(project, "node_modules/main-field")) + "/"), 0);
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
