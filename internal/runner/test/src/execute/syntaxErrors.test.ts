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
import { assert } from "@nevware21/tripwire";
import { _findInlineMap } from "../../../src/execute/inlineMap";
import { _arrowPlace, _syntaxArrow, IServedModule } from "../../../src/execute/stackPositions";
import { _compileSyntaxError, _findSyntaxError, _servedSyntaxError } from "../../../src/execute/syntaxErrors";

// The syntax error is on line 5, and the compiled text has lines the file does not
const BROKEN_TS = [
    "import { it } from \"@nevware21/tripwire\";",
    "export const size: number = 1;",
    "",
    "it(\"never runs\", () => {",
    "    const = 5;",
    "});",
    ""
].join("\n");

// What the page says of a bundle that did not run: the first module it requires is not there
const NOT_THERE = "TripwireError: Cannot find module '/node_modules/@nevware21/tripwire/dist/es5/main/tripwire.js': it is neither installed nor one of the tests' own";

/**
 * A script of a browser or worker run with a syntax error registers none of its modules, so the page can say
 * only that one is not there: the CLI finds the error, and its place in the file, in what the page was served.
 */
describe("execute syntax errors", () => {
    let dir: string;

    function served(file: string, code: string): IServedModule {
        return { moduleId: file.replace(/\\/g, "/"), url: "/__tripwire__/bundle.js", firstLine: 2, lines: code.split("\n").length, code: code };
    }

    beforeEach(() => {
        dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-syntax-")));
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    describe("_findSyntaxError", () => {
        it("gives the line, column and message V8 gives of a module's compiled text", () => {
            const found = _findSyntaxError("var a = 1;\n    const = 5;\n");

            assert.deepEqual(found, { line: 2, column: 11, code: "    const = 5;", message: "SyntaxError: Unexpected token '='" });
        });

        it("parses a module as the page runs it, in the function it is wrapped in", () => {
            assert.isNull(_findSyntaxError("exports.a = 1;\nreturn;\n"), "a return is a function's");
            assert.isNull(_findSyntaxError(""));
            assert.equal(_findSyntaxError("let require = 1;\n")!.line, 1, "require is one of the function's parameters");
        });
    });

    describe("_arrowPlace and _syntaxArrow", () => {
        it("reads the place Node gives ahead of a syntax error's stack", () => {
            const stack = "/a/b.js:3\n\tconst = 5;\n\t      ^\n\nSyntaxError: Unexpected token '='\n    at wrapSafe (node:internal)";
            const arrow = _arrowPlace(stack);

            assert.deepEqual(arrow!.place, { file: "/a/b.js", line: 3, column: 8, code: "\tconst = 5;" });
            assert.equal(stack.substring(arrow!.length), "\n\nSyntaxError: Unexpected token '='\n    at wrapSafe (node:internal)");
            assert.isNull(_arrowPlace("SyntaxError: Unexpected token '='\n    at wrapSafe (node:internal)"));
        });

        it("says where it is with the column, a tab kept, as the file has the line once it is found", () => {
            const file = path.join(dir, "a.ts");
            fs.writeFileSync(file, "line one\n\tconst = 5;\n", "utf8");

            assert.equal(_syntaxArrow({ file: file, line: 9, column: 3, code: "compiled" }, () => file + ":2:8"), file + ":2:8\n\tconst = 5;\n\t      ^");
            assert.equal(_syntaxArrow({ file: file, line: 9, column: 3, code: "compiled" }, () => null), file + ":9:3\ncompiled\n  ^", "as it is, without a place in the file");
            assert.equal(_syntaxArrow({ file: file, line: 9, column: 3, code: "compiled" }, () => file + ":7:1"), file + ":7:1", "a line the file does not have");
            assert.equal(_syntaxArrow({ file: "evalmachine.<anonymous>", line: 1, column: 7, code: "const = 5;" }), "evalmachine.<anonymous>:1:7\nconst = 5;\n      ^");
        });
    });

    describe("_compileSyntaxError", () => {
        it("says what the compiler could not compile a file for, as the node target does", () => {
            const file = path.join(dir, "a.test.ts");
            const error = new SyntaxError("'}' expected. (TS1005)");
            error.stack = file + ":3\n\tcode\n\t  ^\n\nSyntaxError: '}' expected. (TS1005)";

            assert.equal(_compileSyntaxError(error, file.replace(/\\/g, "/")),
                "Failed to load '" + file + "'\n" + file + ":3:4\n\tcode\n\t  ^\n\nSyntaxError: '}' expected. (TS1005)");
        });

        it("has nothing to say of any other error, or of one with no place", () => {
            assert.isNull(_compileSyntaxError(new Error("ENOENT: no such file"), "a.ts"));
            assert.isNull(_compileSyntaxError(new SyntaxError("Unexpected token"), "a.ts"));
            assert.isNull(_compileSyntaxError(null, "a.ts"));
        });
    });

    describe("_servedSyntaxError", () => {
        it("finds the module of a bundle with the syntax error, and its place in the TypeScript file", () => {
            const file = path.join(dir, "a.test.ts");
            fs.writeFileSync(file, BROKEN_TS, "utf8");
            const compiled = ts.transpileModule(BROKEN_TS, {
                compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018, inlineSourceMap: true, inlineSources: true },
                fileName: file
            }).outputText;

            assert.isNotNull(_findSyntaxError(compiled), "TypeScript emits what V8 cannot parse");
            assert.notEqual(_findSyntaxError(compiled)!.line, 5, "on a line of its own");

            const modules = [ served(path.join(dir, "fine.js"), "exports.fine = true;\n"), served(file, compiled) ];
            const message = _servedSyntaxError(NOT_THERE, modules, (module) => _findInlineMap(module.code)!.map);

            // Where the map puts the compiled text's `;`
            assert.equal(message, "Failed to load '" + file + "'\n" + file + ":5:12\n    const = 5;\n           ^\n\nSyntaxError: Unexpected token ';'");
        });

        it("says where it is in a file that is served as it was written", () => {
            const file = path.join(dir, "helper.js");
            fs.writeFileSync(file, "exports.a = 1;\nexports.b = ;\n", "utf8");

            const message = _servedSyntaxError("Failed to load 1 worker module script(s): http://127.0.0.1:1/__tripwire__/bundle.js (Unexpected token ';')",
                [ served(file, "exports.a = 1;\nexports.b = ;\n") ], () => null);

            assert.equal(message, "Failed to load '" + file + "'\n" + file + ":2:13\nexports.b = ;\n            ^\n\nSyntaxError: Unexpected token ';'");
        });

        it("leaves what the page says when it is not that a script did not run, or no module has a syntax error", () => {
            const modules = [ served(path.join(dir, "broken.js"), "exports.b = ;\n") ];

            assert.isNull(_servedSyntaxError("AssertionError: expected 1 to equal 2", modules, () => null));
            assert.isNull(_servedSyntaxError(NOT_THERE, [ served(path.join(dir, "fine.js"), "exports.fine = true;\n") ], () => null));
            assert.isNull(_servedSyntaxError(NOT_THERE, [], () => null));
        });

        it("keeps the place in the compiled text when there should be a map of it, but is not", () => {
            const file = path.join(dir, "gone.ts");
            const message = _servedSyntaxError(NOT_THERE, [ served(file, "\"use strict\";\nconst ;\n") ], () => undefined);

            assert.equal(message, "Failed to load '" + file + "'\n" + file + ":2:7\nconst ;\n      ^\n\nSyntaxError: Unexpected token ';'");
        });
    });
});
