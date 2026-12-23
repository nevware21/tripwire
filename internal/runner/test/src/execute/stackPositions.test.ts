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
import * as ts from "typescript";
import { createRequire } from "module";
import { TraceMap } from "@jridgewell/trace-mapping";
import { assert } from "@nevware21/tripwire";
import { registerTypeScriptHook } from "../../../src/compile/tsCompile";
import { _findInlineMap } from "../../../src/execute/inlineMap";
import * as vm from "vm";
import {
    _isSameCode, _originalPlace, clearMappedStacks, createServedMapper, IServedModule, mapNodeError, mapNodeStack
} from "../../../src/execute/stackPositions";

const _require = createRequire(__filename);

// An interface, and a type on each line, so that no line of the compiled text is where it was
const SOURCE = [
    "export interface IOptions {",
    "    name: string;",
    "    size: number;",
    "}",
    "",
    "type Fail = (options: IOptions) => void;",
    "",
    "export const fail: Fail = (options) => {",
    "    throw new Error(options.name);",
    "};",
    ""
].join("\n");

function compile(fileName: string): string {
    return ts.transpileModule(SOURCE, {
        fileName: fileName,
        compilerOptions: { target: ts.ScriptTarget.ES2018, module: ts.ModuleKind.CommonJS, inlineSourceMap: true, inlineSources: true }
    }).outputText;
}

/** The line and column, from 1, of `text` in the compiled code. */
function placeOf(code: string, text: string): { line: number, column: number } {
    const lines = code.split("\n");
    const line = lines.findIndex((value) => value.indexOf(text) !== -1);

    return { line: line + 1, column: lines[line].indexOf(text) + 1 };
}

/**
 * A failure's stack names the lines of the compiled text that ran. What is printed has those of the files
 * the tests were written in.
 */
describe("execute stack positions", function () {
    this.timeout(60000);

    describe("_originalPlace", () => {
        const file = path.resolve("proj", "test", "a.ts");
        const mapFor = (source: string) => new TraceMap({ version: 3, names: [], sources: [ source ], mappings: "AAWA;AACA" });

        it("gives the place the map has, in the file that was compiled", () => {
            assert.equal(_originalPlace(mapFor("a.ts"), file, 1, 1), file + ":12:1");
            assert.equal(_originalPlace(mapFor("a.ts"), file, 2, 8), file + ":13:1");
            assert.equal(_originalPlace(mapFor("a.ts"), file, 2, 0), file + ":13:1", "a column there is none of");
        });

        it("gives a source of another name by its own path, from beside the file", () => {
            assert.equal(_originalPlace(mapFor("../src/b.ts"), file, 1, 1), path.resolve("proj", "src", "b.ts") + ":12:1");
        });

        it("keeps the place in a package's file whose map names the page's path to its source", () => {
            assert.equal(_originalPlace(mapFor("/node_modules/pkg/src/b.ts"), file, 1, 3), file + ":1:3");
        });

        it("gives the place itself with no map, and none where the map has none", () => {
            assert.equal(_originalPlace(null, file, 4, 5), file + ":4:5");
            assert.isNull(_originalPlace(mapFor("a.ts"), file, 9, 1));
        });
    });

    describe("the node target's stacks", () => {
        let dir: string;
        let file: string;
        let loaded: any;
        let broken: string;
        let syntaxError: any;
        const extensions: any = (_require as any).extensions;

        before(() => {
            dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-stacks-")));
            file = path.join(dir, "fail.ts");
            fs.mkdirSync(path.join(dir, "node_modules"));
            fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "es2018", module: "commonjs", lib: [ "es2018" ], types: [] } }), "utf8");
            fs.writeFileSync(file, SOURCE, "utf8");

            // The syntax error is on line 5, which is a line further on once it is compiled
            broken = path.join(dir, "broken.ts");
            fs.writeFileSync(broken, "export const size: number = 1;\n\nexport function never() {\n    return size;\n    let once = 1; let once = 2;\n}\n", "utf8");

            // The hook the runner loads these tests with is put back
            const savedTs = extensions[".ts"];
            const savedTsx = extensions[".tsx"];
            try {
                registerTypeScriptHook("tsconfig.json", dir);
                loaded = _require(file);
                try {
                    _require(broken);
                } catch (e) {
                    syntaxError = e;
                }
            } finally {
                extensions[".ts"] = savedTs;
                if (savedTsx) {
                    extensions[".tsx"] = savedTsx;
                } else {
                    delete extensions[".tsx"];
                }
            }
        });

        after(() => {
            fs.rmSync(dir, { recursive: true, force: true });
        });

        beforeEach(() => {
            clearMappedStacks();
        });

        function thrown(name: string): any {
            try {
                loaded.fail({ name: name });
            } catch (e) {
                return e;
            }

            return null;
        }

        it("have the lines of the test file", () => {
            const error = thrown("broke");
            assert.isFalse(error.stack.indexOf(file + ":9:11") !== -1, "Node has the compiled text's");

            mapNodeError(error);

            assert.includes(error.stack.split("\n")[1], file + ":9:11");
            assert.equal(error.stack.split("\n")[0], "Error: broke");
        });

        it("are mapped once, however many times they are reported", () => {
            const error = thrown("broke");
            mapNodeError(error);
            const mapped = error.stack;

            mapNodeError(error);
            assert.equal(error.stack, mapped);
            assert.equal(mapNodeStack(mapped, "broke"), mapped);
        });

        it("keep a message that looks like a frame of the file, and frames of other files", () => {
            const message = "see\n    at " + file + ":3:1";
            const other = "    at run (/proj/other.js:3:1)";
            const native = "    at Array.forEach (<anonymous>)";

            const lines = mapNodeStack("Error: " + message + "\n" + [ other, native, "    at async " + file + ":5:11" ].join("\n"), message).split("\n");

            assert.deepEqual(lines, [ "Error: see", "    at " + file + ":3:1", other, native, "    at async " + file + ":9:11" ]);
        });

        it("are left as they are for a file that nyc instruments", () => {
            const gbl: any = globalThis;
            const hadCoverage = gbl.__coverage__;
            const error = thrown("broke");
            const stack = error.stack;

            gbl.__coverage__ = Object.assign({}, hadCoverage);
            gbl.__coverage__[file] = {};
            try {
                assert.equal(mapNodeStack(stack, "broke"), stack);
            } finally {
                if (hadCoverage) {
                    gbl.__coverage__ = hadCoverage;
                } else {
                    delete gbl.__coverage__;
                }
            }
        });

        it("give a syntax error the line in the file as it was written, and show that line", () => {
            const error = Object.assign(new SyntaxError(syntaxError.message), { stack: syntaxError.stack });
            assert.equal(error.stack.indexOf(broken + ":5\n"), -1, "Node has the compiled text's: " + error.stack);

            mapNodeError(error);

            const lines = error.stack.split("\n");
            assert.match(lines[0], /:5:\d+$/, error.stack);
            assert.equal(lines[0].substring(0, lines[0].lastIndexOf(":5:")), broken);
            assert.equal(lines[1], "    let once = 1; let once = 2;");
            assert.match(lines[2], /^ +\^$/);
            assert.includes(error.stack, "\n\nSyntaxError: ");

            const mapped = error.stack;
            mapNodeError(error);
            assert.equal(error.stack, mapped, "once");
        });

        it("leave the place of a syntax error in evaluated code as Node gave it", () => {
            let error: any;
            try {
                vm.runInThisContext("var a = 1;\nconst = 5;", { filename: "evalmachine.<anonymous>" });
            } catch (e) {
                error = e;
            }

            const stack = error.stack;
            assert.equal(stack.indexOf("evalmachine.<anonymous>:2\n"), 0, stack);

            mapNodeError(error);
            assert.equal(error.stack, stack);
        });

        describe("when Node maps them itself, as --enable-source-maps has it", () => {
            const proc: any = process;
            let mapsFile: string;
            let mapsLoaded: any;

            /**
             * Runs `fn` with Node mapping stacks, as `--enable-source-maps` has it, and with `format` as
             * `Error.prepareStackTrace`: `undefined` leaves the formatting to Node on every version.
             */
            function underMaps<T>(format: any, fn: () => T): T {
                const saved = Error.prepareStackTrace;
                const wasEnabled = mapsEnabled();
                Error.prepareStackTrace = format;
                proc.setSourceMapsEnabled(true);
                try {
                    return fn();
                } finally {
                    // Left as it was: a run under --enable-source-maps has Node map the stacks of every test after
                    proc.setSourceMapsEnabled(wasEnabled);
                    Error.prepareStackTrace = saved;
                }
            }

            /** Whether Node maps stacks: Node 18.19 and 20.7 say so, and before them only its flag does. */
            function mapsEnabled(): boolean {
                const enabled = proc.sourceMapsEnabled;
                if (typeof enabled === "boolean") {
                    return enabled;
                }

                return process.execArgv.indexOf("--enable-source-maps") !== -1 || (process.env.NODE_OPTIONS || "").indexOf("--enable-source-maps") !== -1;
            }

            // A formatter of a library's own, as Babel's is on Node 18: Node does not map what it formats
            function plainFormat(error: any, trace: any[]): string {
                return String(error) + trace.map((site) => "\n    at " + site).join("");
            }

            function thrownBy(theModule: any): any {
                try {
                    theModule.fail({ name: "broke" });
                } catch (e) {
                    // Node gives a stack its places when it is first read
                    assert.isString(e.stack);
                    return e;
                }

                return null;
            }

            before(function () {
                if (!proc.setSourceMapsEnabled) {
                    this.skip();
                }

                // Code after the failing line, so that the line Node gives is also one of the compiled text's
                mapsFile = path.join(dir, "mapped.ts");
                const after: string[] = [];
                for (let lp = 0; lp < 20; lp++) {
                    after.push("export const value" + lp + ": number = " + lp + ";");
                }
                fs.writeFileSync(mapsFile, SOURCE + after.join("\n") + "\n", "utf8");

                // Node keeps the map of a file it loads while it maps stacks, and of none it loaded before
                const savedTs = extensions[".ts"];
                const savedTsx = extensions[".tsx"];
                try {
                    underMaps(undefined, () => {
                        registerTypeScriptHook("tsconfig.json", dir);
                        mapsLoaded = _require(mapsFile);
                    });
                } finally {
                    extensions[".ts"] = savedTs;
                    if (savedTsx) {
                        extensions[".tsx"] = savedTsx;
                    } else {
                        delete extensions[".tsx"];
                    }
                }
            });

            it("are left with the lines Node gave them", () => {
                underMaps(undefined, () => {
                    const error = thrownBy(mapsLoaded);
                    assert.includes(error.stack.split("\n")[1], mapsFile + ":9:11", "Node has the test file's");

                    mapNodeError(error);
                    assert.includes(error.stack.split("\n")[1], mapsFile + ":9:11");
                });
            });

            it("are mapped when a formatter of a library's own leaves them as compiled", () => {
                underMaps(plainFormat, () => {
                    const error = thrownBy(mapsLoaded);
                    assert.isFalse(error.stack.indexOf(mapsFile + ":9:11") !== -1, "the formatter has the compiled text's");

                    mapNodeError(error);
                    assert.includes(error.stack.split("\n")[1], mapsFile + ":9:11");
                });
            });

            it("are mapped for a file Node has no map of", () => {
                underMaps(undefined, () => {
                    const error = thrownBy(loaded);
                    assert.isFalse(error.stack.indexOf(file + ":9:11") !== -1, "Node has the compiled text's");

                    mapNodeError(error);
                    assert.includes(error.stack.split("\n")[1], file + ":9:11");
                });
            });

            it("leave Node mapping stacks, or not, as it was before them", function () {
                if (typeof proc.sourceMapsEnabled !== "boolean") {
                    // Only its flag says, which a test cannot change
                    this.skip();
                }

                const before = mapsEnabled();
                try {
                    proc.setSourceMapsEnabled(false);
                    underMaps(undefined, () => {});
                    assert.isFalse(mapsEnabled());

                    // As a run under --enable-source-maps has it, for every test after these
                    proc.setSourceMapsEnabled(true);
                    underMaps(undefined, () => {});
                    assert.isTrue(mapsEnabled());
                } finally {
                    proc.setSourceMapsEnabled(before);
                }
            });
        });

        it("need not be an error's, nor one that can be changed", () => {
            const stack = thrown("broke").stack;
            const frozen = Object.freeze({ message: "broke", stack: stack });

            mapNodeError(frozen);
            mapNodeError(null);
            mapNodeError("only text");
            mapNodeError({ stack: 42 });

            assert.equal(frozen.stack, stack);
            assert.equal(mapNodeStack(""), "");
        });
    });

    describe("what a page was served", () => {
        const file = path.resolve("proj", "test", "fail.ts");
        const moduleId = file.split(path.sep).join("/");
        const code = compile(file);
        const place = placeOf(code, "throw new Error");
        let asked: number;

        function served(extra?: any): IServedModule {
            return Object.assign({ moduleId: moduleId, url: "/test/fail.js", firstLine: 1, lines: code.split("\n").length, code: code }, extra);
        }

        function mapperOf(modules: IServedModule[], getMap?: (module: IServedModule) => any): (text: string) => string {
            return createServedMapper(() => modules, getMap || ((module) => {
                asked++;

                return _findInlineMap(module.code).map;
            }));
        }

        beforeEach(() => {
            asked = 0;
        });

        it("gives each place in a page's text as it is in the test file", () => {
            const map = mapperOf([ served() ]);
            const frame = (at: string) => "Error: broke\n    at fail (" + at + ")\n    at Array.forEach (<anonymous>)";

            assert.equal(map(frame("http://127.0.0.1:1234/test/fail.js:" + place.line + ":" + place.column)), frame(moduleId + ":9:5"));
            assert.equal(map("fail@http://localhost:1234/test/fail.js?v=2#x:" + place.line + ":" + place.column), "fail@" + moduleId + ":9:5", "as Firefox writes it");
            assert.equal(asked, 1, "the map is looked for once");
        });

        it("finds a module in a bundle by its line", () => {
            const map = mapperOf([
                served({ moduleId: "/other.js", url: "/bundle.js", lines: 10, firstLine: 1 }),
                served({ url: "/bundle.js", firstLine: 12 })
            ]);
            const at = (line: number) => "http://localhost:1/bundle.js:" + line + ":" + place.column;

            assert.equal(map(at(place.line + 11)), moduleId + ":9:5");
            assert.equal(map(at(11)), at(11), "a line between two modules is neither's");
            assert.equal(map(at(5000)), at(5000));
        });

        it("gives a module served as it was written its own lines", () => {
            const map = mapperOf([ served({ moduleId: "/proj/test/my file.js", url: "/test/my file.js", firstLine: 3 }) ], () => null);

            assert.equal(map("at http://localhost:1/test/my%20file.js:5:7"), "at /proj/test/my file.js:3:7");
        });

        it("leaves a place alone that it has no module or no map for", () => {
            const url = "http://localhost:1/test/fail.js:5:7";

            assert.equal(mapperOf([])(url), url);
            assert.equal(mapperOf([ served() ], () => undefined)(url), url);
            assert.equal(mapperOf([ served() ], () => {
                throw new Error("cannot compile it now");
            })(url), url);
            assert.equal(mapperOf([ served() ])("http://localhost:1/%zz.js:5:7"), "http://localhost:1/%zz.js:5:7");
            assert.equal(mapperOf([ served() ])("http://localhost:5:7"), "http://localhost:5:7");
            assert.equal(mapperOf([ served() ])("no place in it"), "no place in it");
            assert.isUndefined(mapperOf([ served() ])(undefined));
        });
    });

    describe("_isSameCode", () => {
        it("compares two texts but for the blank lines they end with", () => {
            assert.isTrue(_isSameCode("var a = require(\"./a\");\nrun(a);\n", "var a = require(\"./a\");\nrun(a);"));
            assert.isFalse(_isSameCode("var a = require(\"./a\");\nrun(a);", "var a = require(\"./a\");\nrun(b);"));
        });
    });
});
