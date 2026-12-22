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
import { createRequire } from "module";
import { assert } from "@nevware21/tripwire";
import {
    compileTypeScript, getCompileCacheStatus, getCompiledFile, getProjectFileNames, invalidateTypeScriptProgramCache, loadTypescript,
    registerTypeScriptHook, setGraphTypeCheck, transpileTypeScriptSource, transpileTypeScriptSourceWithMap
} from "../../../src/compile/tsCompile";
import { getCompileProvider } from "../../../src/compile/provider";
import { _isUserError, _userErrorHints } from "../../../src/internal/userError";

const _require = createRequire(__filename);
const _PROJECT_PREFIX = path.join(os.tmpdir(), "tripwire-tsproject-");

const TS_CONFIG = { compilerOptions: { target: "es2018", module: "commonjs", lib: [ "es2018" ], types: [] as string[] } };

// A const enum is only inlined when the file is emitted from a program that also holds the enum's
// declaration, so it tells a program emit apart from a file transpiled on its own.
const ENUMS = "export const enum Color {\n    Red = 1,\n    Green = 2\n}\n";
const MAIN = "import { Color } from \"./enums\";\nexport const red: number = Color.Red;\n";
const TYPE_ERROR = "export const count: number = \"not a number\";\n";

// TypeScript emits something for each of these, which runs without what the file lost
const UNCLOSED = "export const tests: string[] = [];\nfunction suite(fn: () => void) {\n    fn();\n}\nsuite(() => {\n    tests.push(\"one\");\n";
const CONFLICT = "export const tests: string[] = [];\n<<<<<<< HEAD\ntests.push(\"ours\");\n=======\ntests.push(\"theirs\");\n>>>>>>> other\n";

function _configWith(extra: any): any {
    return { compilerOptions: TS_CONFIG.compilerOptions, ...extra };
}

function _caught(fn: () => any): any {
    try {
        fn();
    } catch (e) {
        return e;
    }

    return null;
}

function _hasText(text: string, value: string): boolean {
    return text.indexOf(value) !== -1;
}

function _filesUnder(dir: string, matcher: (name: string) => boolean): string[] {
    const found: string[] = [];
    if (fs.existsSync(dir)) {
        fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                found.push(..._filesUnder(full, matcher));
            } else if (matcher(entry.name)) {
                found.push(full);
            }
        });
    }

    return found;
}

/**
 * Compiling real, throwaway TypeScript projects: the transpile entry points the browser and worker module
 * graph uses, the project file list, the tsc check, and the node require hook with its compile cache.
 */
describe("tsCompile projects", function () {
    // Every case builds at least one TypeScript program, and one runs tsc in a child process
    this.timeout(120000);

    let projects: string[] = [];

    function makeProject(files: { [name: string]: string }, tsconfig?: any): string {
        const dir = fs.mkdtempSync(_PROJECT_PREFIX);

        // A node_modules folder keeps the compile cache inside the project, so it is removed with it
        fs.mkdirSync(path.join(dir, "node_modules"));
        if (tsconfig !== null) {
            fs.writeFileSync(path.join(dir, "tsconfig.json"), typeof tsconfig === "string" ? tsconfig : JSON.stringify(tsconfig || TS_CONFIG), "utf8");
        }

        Object.keys(files).forEach((name) => {
            const target = path.join(dir, name);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, files[name], "utf8");
        });

        projects.push(dir);

        return dir;
    }

    const extensions: any = (_require as any).extensions;

    // Installs the hook for one session, then restores the hook the runner itself loads .ts files
    // with. Re-assigning the earlier hook is also how nyc's require wrapper expects to be unwound.
    function session<T>(register: () => void, fn?: () => T): T {
        const savedTs = extensions[".ts"];
        const savedTsx = extensions[".tsx"];

        try {
            register();

            return fn ? fn() : undefined;
        } finally {
            extensions[".ts"] = savedTs;
            if (savedTsx === undefined) {
                delete extensions[".tsx"];
            } else {
                extensions[".tsx"] = savedTsx;
            }

            Object.keys(_require.cache).forEach((key) => {
                if (key.indexOf(_PROJECT_PREFIX) === 0) {
                    delete _require.cache[key];
                }
            });
        }
    }

    function hookSession<T>(dir: string, fn: () => T, checkDiagnostics?: boolean, overrides?: any, options?: any, projectPath?: string): T {
        return session(() => registerTypeScriptHook(projectPath || "tsconfig.json", dir, checkDiagnostics, overrides, options), fn);
    }

    function load(dir: string, name: string): any {
        return _require(path.join(dir, name));
    }

    afterEach(() => {
        setGraphTypeCheck(false);
        invalidateTypeScriptProgramCache();
        projects.forEach((dir) => {
            fs.rmSync(dir, { recursive: true, force: true });
        });
        projects = [];
    });

    describe("loadTypescript", () => {
        it("loads the compiler, falling back to the runner's own install", () => {
            const ts = loadTypescript(makeProject({}));

            assert.isFunction(ts.transpileModule);
            assert.isString(ts.version);
        });

        it("refuses a TypeScript with no JavaScript API, naming the version to install", () => {
            // TypeScript 7's `typescript` export: its version, and no compiler to call
            const dir = makeProject({
                "node_modules/typescript/package.json": JSON.stringify({ name: "typescript", version: "7.0.2", main: "./lib/version.cjs" }),
                "node_modules/typescript/lib/version.cjs": "module.exports = { version: \"7.0.2\", versionMajorMinor: \"7.0\" };\n"
            });

            let caught: any;
            try {
                loadTypescript(dir);
            } catch (e) {
                caught = e;
            }

            assert.isTrue(_isUserError(caught), "a user error, not an unexpected tripwire failure");
            assert.includes(caught.message, "The 'typescript' 7.0.2 found from '" + dir + "' has no JavaScript API to compile test files with");
            // The command alone on its line, so the line pastes into any shell; TypeScript 5 on the next
            const hints = _userErrorHints(caught);
            assert.equal(hints[0], "npm install --save-dev typescript@6");
            assert.includes(hints[1], "npm install --save-dev typescript@5");
        });
    });

    describe("getProjectFileNames", () => {
        it("lists the project's files and keeps them until the program cache is invalidated", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN });
            const names = () => (getProjectFileNames("tsconfig.json", dir) || []).map((f) => path.basename(f)).sort();

            assert.deepEqual(names(), [ "enums.ts", "main.ts" ]);

            fs.writeFileSync(path.join(dir, "later.ts"), "export {};\n", "utf8");
            assert.deepEqual(names(), [ "enums.ts", "main.ts" ], "the cached list is kept");

            invalidateTypeScriptProgramCache();
            assert.deepEqual(names(), [ "enums.ts", "later.ts", "main.ts" ]);
        });

        it("returns null for a missing, unreadable or empty project", () => {
            assert.isNull(getProjectFileNames("missing.json", makeProject({})));
            assert.isNull(getProjectFileNames("tsconfig.json", makeProject({}, "{")));
            assert.isNull(getProjectFileNames("tsconfig.json", makeProject({}, _configWith({ include: [ "nothing/**" ] }))));
        });
    });

    describe("compileTypeScript", () => {
        it("type-checks a clean project with tsc", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN });

            compileTypeScript("tsconfig.json", dir);
        });

        it("reports a missing project file as a user error", () => {
            const dir = makeProject({});
            const failure = _caught(() => compileTypeScript("missing.json", dir));

            assert.isTrue(_isUserError(failure));
            assert.includes(failure.message, "TypeScript project file not found: " + path.join(dir, "missing.json"));
        });
    });

    describe("transpileTypeScriptSource", () => {
        it("emits from the nearest tsconfig's program, inlining const enums from other project files", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "src/main.ts": MAIN.replace("./enums", "../enums") });

            const output = transpileTypeScriptSource(path.join(dir, "src", "main.ts"), "", dir);

            assert.includes(output, "1 /* Color.Red */");
            assert.isFalse(_hasText(output, "require("), "the const enum import is erased");
            assert.isFalse(_hasText(output, "sourceMappingURL"), "no source map is asked for");
        });

        it("uses an explicit project path relative to cwd", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN }, null);
            fs.mkdirSync(path.join(dir, "config"));
            fs.writeFileSync(path.join(dir, "config", "tsconfig.app.json"), JSON.stringify(_configWith({ files: [ "../enums.ts", "../main.ts" ] })), "utf8");

            assert.includes(transpileTypeScriptSource(path.join(dir, "main.ts"), "", dir, "config/tsconfig.app.json"), "1 /* Color.Red */");
        });

        it("keeps each file's emit until the program cache is invalidated", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN });
            const file = path.join(dir, "main.ts");

            const first = transpileTypeScriptSource(file, "", dir);
            fs.writeFileSync(file, "export const red: number = 7;\n", "utf8");

            assert.equal(transpileTypeScriptSource(file, "", dir), first, "the cached emit is returned");

            invalidateTypeScriptProgramCache();
            assert.includes(transpileTypeScriptSource(file, "", dir), "exports.red = 7");
        });

        it("adds a file the project does not include to its program, still inlining the project's const enums", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "extra.ts": MAIN }, _configWith({ files: [ "enums.ts" ] }));

            assert.includes(transpileTypeScriptSource(path.join(dir, "extra.ts"), "", dir), "1 /* Color.Red */");
        });

        it("transpiles the given source on its own when the program has no such file", () => {
            const dir = makeProject({ "enums.ts": ENUMS });
            const file = path.join(dir, "notOnDisk.ts");

            const output = transpileTypeScriptSource(file, MAIN, dir);
            assert.includes(output, "require(\"./enums\")");
            assert.includes(output, "Color.Red");

            assert.equal(transpileTypeScriptSource(file, MAIN, dir), output, "the missing file is remembered, and the source transpiled again");
        });

        it("transpiles the given source on its own when the project is missing, broken or empty", () => {
            const check = (dir: string, projectPath?: string) => {
                const output = transpileTypeScriptSource(path.join(dir, "main.ts"), MAIN, dir, projectPath);
                assert.includes(output, "require(\"./enums\")", dir);
                assert.isFalse(_hasText(output, "sourceMappingURL"));
            };

            check(makeProject({ "enums.ts": ENUMS, "main.ts": MAIN }), "missing.json");
            check(makeProject({ "enums.ts": ENUMS, "main.ts": MAIN }, "{"));
            check(makeProject({ "enums.ts": ENUMS, "main.ts": MAIN }, _configWith({ include: [ "nothing/**" ] })));
        });

        it("transpiles the given source on its own when no tsconfig is found above the file", function () {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN }, null);
            for (let current = dir; ; current = path.dirname(current)) {
                if (fs.existsSync(path.join(current, "tsconfig.json"))) {
                    // A tsconfig above the temp folder would be found instead
                    this.skip();
                }

                if (path.dirname(current) === current) {
                    break;
                }
            }

            assert.includes(transpileTypeScriptSource(path.join(dir, "main.ts"), MAIN, dir), "require(\"./enums\")");
        });
    });

    describe("a syntax error", () => {
        function check(error: any, file: string, line: number, code: string, message: string) {
            assert.isInstanceOf(error, SyntaxError);
            assert.equal(error.message.split("\n")[0], message);
            assert.equal(error.stack.split("\n").slice(0, 2).join("\n"), file + ":" + line + "\n" + code, "in the form Node gives its own");
            assert.match(error.stack.split("\n")[2], /^\s*\^$/);
            assert.equal(error.stack.split("\n").slice(3).join("\n"), "\nSyntaxError: " + error.message, "with no frames, as they are the compiler's");
            assert.isFalse(_isUserError(error), "it is of a file, which whoever loads it names");
        }

        it("is thrown rather than what TypeScript makes of the file, for an unclosed bracket and a merge conflict", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "unclosed.ts": UNCLOSED, "conflict.ts": CONFLICT, "main.ts": MAIN });
            const unclosed = path.join(dir, "unclosed.ts");
            const conflict = path.join(dir, "conflict.ts");

            [ transpileTypeScriptSource, transpileTypeScriptSourceWithMap ].forEach((transpile) => {
                const error = _caught(() => transpile(unclosed, UNCLOSED, dir));
                check(error, unclosed, 7, "", "'}' expected. (TS1005)");
                assert.equal(error.message.split("\n")[1], "    The parser expected to find a '}' to match the '{' token here: " + unclosed + ":5:13");

                check(_caught(() => transpile(conflict, CONFLICT, dir)), conflict, 2, "<<<<<<< HEAD", "Merge conflict marker encountered. (TS1185)");
                assert.includes(transpile(path.join(dir, "main.ts"), MAIN, dir), "1 /* Color.Red */", "the project's other files compile");
            });
        });

        it("is thrown for a file compiled on its own, and for one whose project cannot be read", () => {
            const dir = makeProject({}, "{");
            const file = path.join(dir, "notOnDisk.ts");

            check(_caught(() => transpileTypeScriptSource(file, UNCLOSED, dir)), file, 7, "", "'}' expected. (TS1005)");
            check(_caught(() => transpileTypeScriptSource(file, "\tconst = 5;\n", dir)), file, 1, "\tconst = 5;", "Variable declaration expected. (TS1134)");
        });

        it("is thrown by each way the hook compiles a file, and is not cached", () => {
            const ways: { [name: string]: any } = { program: undefined, isolated: { isolatedTranspile: true }, uncached: { emitCache: false } };

            Object.keys(ways).forEach((name) => {
                const dir = makeProject({ "good.ts": "export const good: number = 1;\n", "bad.ts": CONFLICT });
                const bad = path.join(dir, "bad.ts");

                // The second run reads what the first cached
                for (let round = 0; round < 2; round++) {
                    hookSession(dir, () => {
                        assert.equal(load(dir, "good.ts").good, 1, name);
                        check(_caught(() => load(dir, "bad.ts")), bad, 2, "<<<<<<< HEAD", "Merge conflict marker encountered. (TS1185)");
                        assert.isNull(getCompiledFile(bad), name + ": it has no compiled text to look a place up in");
                    }, false, undefined, ways[name]);
                }

                fs.writeFileSync(bad, "export const tests: string[] = [ \"mended\" ];\n", "utf8");
                hookSession(dir, () => assert.deepEqual(load(dir, "bad.ts").tests, [ "mended" ], name), false, undefined, ways[name]);
            });
        });

        it("forgets what a file compiled to before it was broken", () => {
            const dir = makeProject({ "main.ts": "export const value: number = 1;\n" });
            const file = path.join(dir, "main.ts");

            hookSession(dir, () => load(dir, "main.ts"));
            assert.isObject(getCompiledFile(file));

            fs.writeFileSync(file, "\n\nconst = 5;\n", "utf8");
            check(_caught(() => hookSession(dir, () => load(dir, "main.ts"))), file, 3, "const = 5;", "Variable declaration expected. (TS1134)");
            assert.isNull(getCompiledFile(file));
        });

        it("is not what an error of its types is, nor a problem of the project's options", () => {
            const loose = TYPE_ERROR + "export const again = 1;\nlet count2 = 1;\nlet count2 = 2;\n";
            const dir = makeProject({ "loose.ts": loose });
            const odd = makeProject({ "loose.ts": loose }, { compilerOptions: { ...TS_CONFIG.compilerOptions, noSuchOption: true } });

            assert.includes(transpileTypeScriptSource(path.join(dir, "loose.ts"), loose, dir), "exports.again = 1");
            assert.includes(transpileTypeScriptSource(path.join(odd, "loose.ts"), loose, odd), "exports.again = 1");
        });
    });

    describe("transpileTypeScriptSourceWithMap", () => {
        function inlineMap(output: string): any {
            const parts = output.split("sourceMappingURL=data:application/json;base64,");
            assert.equal(parts.length, 2, "one inline source map");

            return JSON.parse(Buffer.from(parts[1].trim(), "base64").toString("utf8"));
        }

        it("embeds an inline source map holding the original source", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN });

            const output = transpileTypeScriptSourceWithMap(path.join(dir, "main.ts"), "", dir);

            assert.includes(output, "1 /* Color.Red */");
            assert.includes(inlineMap(output).sourcesContent[0], "Color.Red");
        });

        it("keeps what it emits apart from what is emitted without maps", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN });
            const file = path.join(dir, "main.ts");

            assert.isFalse(_hasText(transpileTypeScriptSource(file, "", dir), "sourceMappingURL"));
            assert.includes(transpileTypeScriptSourceWithMap(file, "", dir), "sourceMappingURL");
            assert.isFalse(_hasText(transpileTypeScriptSource(file, "", dir), "sourceMappingURL"));
        });

        it("embeds the map in the fallback transpile as well", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN });

            const output = transpileTypeScriptSourceWithMap(path.join(dir, "main.ts"), MAIN, dir, "missing.json");

            assert.includes(output, "require(\"./enums\")");
            assert.includes(inlineMap(output).sourcesContent[0], "Color.Red");
        });
    });

    describe("compiler options", () => {
        const ARROW = "export const twice = (x: number) => x ** 2;\n";
        const asCompiled = (text: string) => text.split("\n").filter((line) => /^(?:var|const) twice =/.test(line)).join("");

        // What the browser and worker targets are given for a file, and what the node target's hook makes of it
        function compiled(dir: string, overrides?: any, projectPath?: string): string {
            const text = transpileTypeScriptSource(path.join(dir, "arrow.ts"), fs.readFileSync(path.join(dir, "arrow.ts"), "utf8"), dir, projectPath, overrides);

            hookSession(dir, () => {
                load(dir, "arrow.ts");
                assert.equal(getCompiledFile(path.join(dir, "arrow.ts")).text.split("//# sourceMappingURL")[0].trim(), text.trim(), "each target is given the same code");
            }, false, overrides, undefined, projectPath);

            return asCompiled(text);
        }

        it("has the project's own target, and ES2018 when it names none", () => {
            const withTarget = (target?: string) => makeProject({ "arrow.ts": ARROW }, { compilerOptions: { target: target, module: "commonjs", types: [] as string[] } });

            assert.equal(compiled(withTarget("es5")), "var twice = function (x) { return Math.pow(x, 2); };");
            assert.equal(compiled(withTarget("es2015")), "const twice = (x) => Math.pow(x, 2);");
            assert.equal(compiled(withTarget("esnext")), "const twice = (x) => x ** 2;");
            assert.equal(compiled(withTarget()), "const twice = (x) => x ** 2;");
            assert.equal(compiled(makeProject({ "arrow.ts": ARROW }, null), undefined, "missing.json"), "const twice = (x) => x ** 2;");
        });

        it("has the config file's options over the project's, by the names a tsconfig uses or the API's numbers", () => {
            const dir = makeProject({ "arrow.ts": ARROW });

            assert.equal(compiled(dir, { target: "ES5" }), "var twice = function (x) { return Math.pow(x, 2); };");
            assert.equal(compiled(dir, { target: 2 }), "const twice = (x) => Math.pow(x, 2);");
            assert.equal(compiled(dir, { target: undefined }), "const twice = (x) => x ** 2;");
            assert.equal(compiled(dir, { module: "esnext", target: "es5" }), "var twice = function (x) { return Math.pow(x, 2); };", "every target takes CommonJS modules");
        });

        it("refuses an option TypeScript does not know the value of, naming the config file's object", () => {
            const dir = makeProject({ "arrow.ts": ARROW });

            const failure = _caught(() => transpileTypeScriptSource(path.join(dir, "arrow.ts"), ARROW, dir, undefined, { target: "ES1" }));

            assert.isTrue(_isUserError(failure));
            assert.includes(failure.message, "The 'tsconfig' object in the tripwire config file has compiler options TypeScript ");
            assert.includes(failure.message, "'--target'");
            assert.includes(_userErrorHints(failure)[0], "{ \"target\": \"ES2022\" }");
        });

        it("has nothing of where the project's build writes its output, so that a map's paths are from the file", () => {
            const dir = makeProject({ "src/main.ts": "export const main = 1;\n", "src/deep/other.ts": "export const other = 1;\n" }, {
                compilerOptions: {
                    target: "es2018", module: "commonjs", types: [], outDir: "out", rootDir: "src", declaration: true, declarationDir: "types",
                    composite: true, sourceRoot: "/elsewhere", mapRoot: "/maps", sourceMap: true
                },
                include: [ "src" ]
            });
            const file = path.join(dir, "src", "deep", "other.ts");

            const map = JSON.parse(Buffer.from(transpileTypeScriptSourceWithMap(file, "", dir).split("base64,")[1].trim(), "base64").toString("utf8"));
            assert.deepEqual(map.sources, [ "other.ts" ]);
            assert.equal(map.sourceRoot, "");

            hookSession(dir, () => assert.equal(load(dir, "src/deep/other.ts").other, 1));
            assert.isFalse(fs.existsSync(path.join(dir, "out")));
            assert.isFalse(fs.existsSync(path.join(dir, "types")));
        });

        it("compiles a project that has JavaScript files of its own", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN, "plain.js": "module.exports = 1;\n" }, { compilerOptions: Object.assign({ allowJs: true }, TS_CONFIG.compilerOptions) });

            setGraphTypeCheck(true);
            assert.includes(transpileTypeScriptSource(path.join(dir, "main.ts"), "", dir), "1 /* Color.Red */");
            hookSession(dir, () => assert.equal(load(dir, "main.ts").red, 1), true);
        });

        it("type-checks a project whose modules are not CommonJS, with the module options it has", () => {
            const entry = "import { Color } from \"./enums\";\nimport type { IShape } from \"./shape\";\nexport const shape: IShape = { color: Color.Red };\n";
            const files = { "enums.ts": "export enum Color {\n    Red = 1\n}\n", "shape.ts": "export interface IShape {\n    color: number;\n}\n", "main.ts": entry };
            const bundled = { module: "esnext", moduleResolution: "bundler" };

            [
                { module: "nodenext", moduleResolution: "nodenext" },
                { module: "node16", moduleResolution: "node16" },
                bundled,
                Object.assign({ isolatedModules: true, verbatimModuleSyntax: true, allowImportingTsExtensions: true, noEmit: true }, bundled)
            ].forEach((options) => {
                const dir = makeProject(files, { compilerOptions: Object.assign({ target: "ES2020", strict: true, types: [] }, options) });
                const named = JSON.stringify(options);

                setGraphTypeCheck(true);
                assert.includes(transpileTypeScriptSource(path.join(dir, "main.ts"), "", dir), "require(\"./enums\")", named);
                hookSession(dir, () => assert.equal(load(dir, "main.ts").shape.color, 1, named), true);
                hookSession(dir, () => assert.equal(load(dir, "main.ts").shape.color, 1, named), true, undefined, { incremental: true, emitCache: false });

                fs.writeFileSync(path.join(dir, "main.ts"), entry + TYPE_ERROR, "utf8");
                assert.includes(_caught(() => hookSession(dir, () => null, true)).message, "TypeScript compile failed with 1 error(s)", named);
            });
        });

        it("does not check the declarations of what is installed, unless the project says to", () => {
            const files = {
                "main.ts": "/// <reference types=\"broken\" />\nexport const main = 1;\n",
                "node_modules/@types/broken/index.d.ts": "interface IBroken extends INotThere {\n}\n"
            };

            setGraphTypeCheck(true);
            const skipping = makeProject(files);
            assert.includes(transpileTypeScriptSource(path.join(skipping, "main.ts"), "", skipping), "exports.main = 1");
            hookSession(skipping, () => assert.equal(load(skipping, "main.ts").main, 1), true);

            const checking = makeProject(files, { compilerOptions: Object.assign({ skipLibCheck: false }, TS_CONFIG.compilerOptions) });
            assert.includes(_caught(() => transpileTypeScriptSource(path.join(checking, "main.ts"), "", checking)).message, "INotThere");
            assert.includes(_caught(() => hookSession(checking, () => null, true)).message, "INotThere");
        });
    });

    describe("getCompiledFile", () => {
        it("gives what the hook compiled a file to, with its map, and null for any other", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN });
            const file = path.join(dir, "main.ts");

            hookSession(dir, () => load(dir, "main.ts"));

            assert.includes(getCompiledFile(file).text, "sourceMappingURL=data:application/json;base64,");
            assert.isNull(getCompiledFile(path.join(dir, "enums.ts")), "never loaded: its enum was inlined");
            assert.isNull(getCompiledFile(path.join(dir, "missing.ts")));
        });
    });

    describe("getCompileProvider", () => {
        it("shares one provider backed by the TypeScript compiler", () => {
            const provider = getCompileProvider();

            assert.equal(getCompileProvider(), provider);
            assert.equal(provider.compile, compileTypeScript);
            assert.equal(provider.registerHook, registerTypeScriptHook);
        });

        it("transpiles with a source map only when one is asked for", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN });
            const file = path.join(dir, "main.ts");

            assert.isFalse(_hasText(getCompileProvider().transpile(file, "", dir), "sourceMappingURL"));
            assert.includes(getCompileProvider().transpile(file, "", dir, true), "sourceMappingURL");
            assert.includes(getCompileProvider().transpile(file, MAIN, dir, true, "missing.json"), "require(\"./enums\")");
        });
    });

    describe("graph type-check", () => {
        it("checks the program it emits from, reporting a type error as a user error", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN, "bad.ts": TYPE_ERROR });
            setGraphTypeCheck(true);

            const failure = _caught(() => transpileTypeScriptSource(path.join(dir, "main.ts"), "", dir));

            assert.isTrue(_isUserError(failure));
            assert.includes(failure.message, "TypeScript compile failed with 1 error(s)");
            assert.includes(failure.message, "TS2322");
            assert.includes(failure.message, "bad.ts");
        });

        it("does not check when it is turned off", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN, "bad.ts": TYPE_ERROR });

            assert.includes(transpileTypeScriptSource(path.join(dir, "main.ts"), "", dir), "1 /* Color.Red */");
        });

        it("checks a rebuilt program again once the program cache is invalidated", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN });
            const file = path.join(dir, "main.ts");
            setGraphTypeCheck(true);

            assert.includes(transpileTypeScriptSource(file, "", dir), "1 /* Color.Red */");

            fs.writeFileSync(path.join(dir, "bad.ts"), TYPE_ERROR, "utf8");
            assert.includes(transpileTypeScriptSource(file, "", dir), "1 /* Color.Red */", "the checked program is reused");

            invalidateTypeScriptProgramCache();
            assert.includes(_caught(() => transpileTypeScriptSource(file, "", dir)).message, "TypeScript compile failed with 1 error(s)");
        });
    });

    describe("registerTypeScriptHook", () => {
        it("compiles required .ts and .tsx files through the project's program", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN, "view.tsx": "export const kind: string = \"tsx\";\n" });

            hookSession(dir, () => {
                assert.equal(load(dir, "main.ts").red, 1);
                assert.equal(load(dir, "view.tsx").kind, "tsx");
                assert.isUndefined(_require.cache[path.join(dir, "enums.ts")], "the const enum import was erased");
            });

            assert.deepEqual(getCompileCacheStatus(), { state: "rebuilt", checkSkipped: false, reason: "nothing cached for this project yet" });
        });

        it("reuses the cached compile while nothing changes, and rebuilds when a file does", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN });

            hookSession(dir, () => load(dir, "main.ts"));

            hookSession(dir, () => {
                assert.deepEqual(getCompileCacheStatus(), { state: "reused", checkSkipped: false, reason: "" });
                assert.equal(load(dir, "main.ts").red, 1, "loaded from the emit cache");
            });

            fs.writeFileSync(path.join(dir, "enums.ts"), ENUMS.replace("Red = 1", "Red = 5"), "utf8");
            hookSession(dir, () => {
                const status = getCompileCacheStatus();
                assert.equal(status.state, "rebuilt");
                assert.includes(status.reason, "enums.ts changed");
                assert.equal(load(dir, "main.ts").red, 5);
            });
        });

        it("type-checks the project first when asked, reporting a type error as a user error", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN, "bad.ts": TYPE_ERROR });

            const failure = _caught(() => hookSession(dir, () => null, true));

            assert.isTrue(_isUserError(failure));
            assert.includes(failure.message, "TypeScript compile failed with 1 error(s)");
            hookSession(dir, () => assert.equal(load(dir, "main.ts").red, 1), false);
        });

        it("checks only the files the run reaches under the run scope", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN, "bad.ts": TYPE_ERROR });
            const scoped = { typeCheckScope: "run", scopeFiles: [ path.join(dir, "main.ts") ] };

            hookSession(dir, () => assert.equal(load(dir, "main.ts").red, 1), true, undefined, scoped);
            assert.isNotNull(_caught(() => hookSession(dir, () => null, true)), "the whole project still fails");
        });

        it("reuses each run scope's own compile when runs alternate between them", () => {
            // One manifest shared by both was replaced by each in turn, so every run was "rebuilt"
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN, "other.ts": "export const other: number = 2;\n" });
            const mainScope = { typeCheckScope: "run", scopeFiles: [ path.join(dir, "main.ts") ] };
            const otherScope = { typeCheckScope: "run", scopeFiles: [ path.join(dir, "other.ts") ] };

            hookSession(dir, () => load(dir, "main.ts"), true, undefined, mainScope);
            hookSession(dir, () => load(dir, "other.ts"), true, undefined, otherScope);

            hookSession(dir, () => assert.equal(load(dir, "main.ts").red, 1), true, undefined, mainScope);
            assert.deepEqual(getCompileCacheStatus(), { state: "reused", checkSkipped: true, reason: "" }, "the first scope again");
            hookSession(dir, () => assert.equal(load(dir, "other.ts").other, 2), true, undefined, otherScope);
            assert.deepEqual(getCompileCacheStatus(), { state: "reused", checkSkipped: true, reason: "" }, "and the second");
        });

        it("skips the type-check when the cached compile was already checked", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN });

            hookSession(dir, () => load(dir, "main.ts"), false);

            hookSession(dir, () => load(dir, "main.ts"), true);
            assert.deepEqual(getCompileCacheStatus(), { state: "reused", checkSkipped: false, reason: "the cached compile came from a run that did not type-check" });

            hookSession(dir, () => load(dir, "main.ts"), true);
            assert.deepEqual(getCompileCacheStatus(), { state: "reused", checkSkipped: true, reason: "" });
        });

        it("applies the tsconfig overrides", () => {
            const dir = makeProject({ "loose.ts": "export function echo(value) {\n    return value;\n}\n" });

            hookSession(dir, () => assert.equal(load(dir, "loose.ts").echo(3), 3), true);

            const failure = _caught(() => hookSession(dir, () => null, true, { noImplicitAny: true }));
            assert.includes(failure.message, "TS7006");
        });

        it("keeps incremental build info for a checked run, even when the check fails", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN });
            const buildInfo = () => _filesUnder(path.join(dir, "node_modules"), (name) => /\.tsbuildinfo$/.test(name));

            hookSession(dir, () => assert.equal(load(dir, "main.ts").red, 1), true, undefined, { incremental: true });
            assert.equal(buildInfo().length, 1);
            const emitted = _filesUnder(dir, (name) => /\.js$/.test(name)).filter((file) => file.indexOf(path.join(dir, "node_modules")) !== 0);
            assert.equal(emitted.length, 0, "no .js is written next to the sources");

            fs.writeFileSync(path.join(dir, "bad.ts"), TYPE_ERROR, "utf8");
            const failure = _caught(() => hookSession(dir, () => null, true, undefined, { incremental: true }));
            assert.includes(failure.message, "TypeScript compile failed with 1 error(s)");
            assert.equal(buildInfo().length, 2, "the new root set keeps its own state");
        });

        it("transpiles each file on its own when isolated, reusing the emit cache", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN });

            hookSession(dir, () => {
                assert.equal(load(dir, "main.ts").red, 1);
                assert.isObject(_require.cache[path.join(dir, "enums.ts")], "the preserved enum is required at runtime");
            }, false, undefined, { isolatedTranspile: true });

            const status = getCompileCacheStatus();
            assert.equal(status.state, "isolated");
            assert.includes(status.reason, "each file is compiled on its own");

            const cached = _filesUnder(path.join(dir, "node_modules"), () => true).length;
            assert.isAbove(cached, 0, "the emitted files are cached");

            hookSession(dir, () => assert.equal(load(dir, "main.ts").red, 1), false, undefined, { isolatedTranspile: true });
            assert.equal(_filesUnder(path.join(dir, "node_modules"), () => true).length, cached, "the second run only reads the cache");
        });

        it("runs without the compile cache when it is turned off", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN });

            hookSession(dir, () => assert.equal(load(dir, "main.ts").red, 1), false, undefined, { emitCache: false });

            assert.deepEqual(getCompileCacheStatus(), { state: "off", checkSkipped: false, reason: "the compile cache is disabled" });
            assert.equal(_filesUnder(path.join(dir, "node_modules"), () => true).length, 0);
        });

        it("adds a required file the project does not include to its program", () => {
            const dir = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN, "extra.ts": MAIN.replace("red", "extra") }, _configWith({ files: [ "enums.ts", "main.ts" ] }));

            hookSession(dir, () => {
                assert.equal(load(dir, "main.ts").red, 1);
                assert.equal(load(dir, "extra.ts").extra, 1);
            });

            hookSession(dir, () => assert.equal(load(dir, "extra.ts").extra, 1));
            assert.equal(getCompileCacheStatus().state, "reused", "the added file was recorded with the program");
        });

        it("compiles a file with a type error in it, whatever the project has noEmitOnError set to", () => {
            const dir = makeProject({
                "enums.ts": ENUMS,
                "loose.ts": "import { Color } from \"./enums\";\nconst count: number = \"text\";\nexport const value = count + Color.Red;\n"
            }, _configWith({ compilerOptions: { ...TS_CONFIG.compilerOptions, noEmitOnError: true } }));

            hookSession(dir, () => {
                assert.equal(load(dir, "loose.ts").value, "text1");
                assert.isUndefined(_require.cache[path.join(dir, "enums.ts")], "the const enum was inlined, so the program emitted it");
            });
        });

        it("transpiles a file on its own when the program has no .js for it", () => {
            // "preserve" has the program emit a .jsx file
            const dir = makeProject({ "view.tsx": "export const view: number = 4;\n" }, _configWith({ compilerOptions: { ...TS_CONFIG.compilerOptions, jsx: "preserve" } }));

            hookSession(dir, () => assert.equal(load(dir, "view.tsx").view, 4));
        });

        it("compiles with its default options when the project file is missing or broken", () => {
            const missing = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN }, null);
            const broken = makeProject({ "enums.ts": ENUMS, "main.ts": MAIN }, "{");

            hookSession(missing, () => assert.equal(load(missing, "main.ts").red, 1));
            hookSession(broken, () => assert.equal(load(broken, "main.ts").red, 1));
        });
    });
});
