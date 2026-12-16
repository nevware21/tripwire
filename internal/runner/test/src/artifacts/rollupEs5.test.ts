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
import { assert } from "@nevware21/tripwire";

/* eslint-disable @typescript-eslint/no-var-requires */
const ts = require("typescript");
const rollup = require("rollup");
const resolvePlugin = require("@rollup/plugin-node-resolve");
const nodeResolve = resolvePlugin.nodeResolve || resolvePlugin.default || resolvePlugin;
/* eslint-enable @typescript-eslint/no-var-requires */

const REPO = path.resolve(__dirname, "../../../../..");

/**
 * tools/rollupEs5.js, which core's and shim/chai's rollup configs share: which builds are ES5, the
 * resolver that keeps each dependency's ES5 build in them, and the check that fails a build holding
 * anything an ES5 engine cannot parse. The resolver is run through Rollup itself, over packages made
 * for each test.
 */
describe("tools rollupEs5", function () {
    this.timeout(30000);

    const es5 = require(path.join(REPO, "tools", "rollupEs5.js"))(ts);
    let dir: string;

    function write(file: string, text: string): void {
        fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        fs.writeFileSync(path.join(dir, file), text, "utf8");
    }

    async function bundle(entry: string, format: string, plugins: any[]): Promise<string> {
        const built = await rollup.rollup({ input: path.join(dir, entry), plugins: plugins, onwarn: (): void => undefined });
        try {
            const generated = await built.generate({ format: format, name: "out" });
            return generated.output[0].code;
        } finally {
            await built.close();
        }
    }

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-rollup-es5-"));
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    describe("isEs5", () => {
        it("tells the ES5 builds from the others by their source folder", () => {
            assert.isTrue(es5.isEs5("build/es5/mod"));
            assert.isFalse(es5.isEs5("build/es6/mod"));
            assert.isFalse(es5.isEs5("build/es55/mod"), "a folder named es5, not one that starts so");
        });
    });

    describe("preferMainFields", () => {
        beforeEach(() => {
            // A package whose "exports" sends an import to its ES6 build, beside an ES5 "module" one
            write("node_modules/split/package.json", JSON.stringify({
                name: "split", main: "cjs.js", module: "es5.js", sideEffects: false,
                exports: { ".": { "import": "./es6.js", "require": "./cjs.js" } }
            }));
            write("node_modules/split/es5.js", "export var used = \"from es5\";\nglobalThis.__splitSideEffect = 1;\n");
            write("node_modules/split/es6.js", "export const used = \"from es6\";\n");
            write("node_modules/split/cjs.js", "exports.used = \"from cjs\";\n");

            // One with no ES module build but the ES6 one: its "main" is CommonJS
            write("node_modules/nomodule/package.json", JSON.stringify({
                name: "nomodule", main: "cjs.js", exports: { ".": { "import": "./es6.js", "require": "./cjs.js" } }
            }));
            write("node_modules/nomodule/es6.js", "export const other = \"nomodule es6\";\n");
            write("node_modules/nomodule/cjs.js", "exports.other = \"nomodule cjs\";\n");
        });

        function plugins(): any[] {
            return [ es5.preferMainFields([ "module", "main" ]), nodeResolve({ mainFields: [ "module", "main" ] }) ];
        }

        it("takes a package's ES5 module build where its exports would give the ES6 one", async () => {
            write("entry.js", "import { used } from \"split\";\nexport var out = used;\n");

            const code = await bundle("entry.js", "es", plugins());
            assert.includes(code, "from es5");
            assert.equal(code.indexOf("from es6"), -1);

            const plain = await bundle("entry.js", "es", [ nodeResolve({ mainFields: [ "module", "main" ] }) ]);
            assert.includes(plain, "from es6", "which is what node-resolve alone picks");
        });

        it("never takes a package's main, which may be CommonJS, in place of the build node-resolve found", async () => {
            write("entry.js", "import { other } from \"nomodule\";\nexport var out = other;\n");

            const code = await bundle("entry.js", "es", plugins());
            assert.includes(code, "nomodule es6", "left as node-resolve found it");
            assert.equal(code.indexOf("nomodule cjs"), -1);
        });

        it("keeps what the package says of its side effects, as node-resolve does", async () => {
            write("entry.js", "import \"split\";\nexport var out = 1;\n");

            const code = await bundle("entry.js", "es", plugins());
            assert.equal(code.indexOf("__splitSideEffect"), -1, "a package with sideEffects: false that nothing is used from is left out");
        });

        it("leaves paths, files within a package and Node's built-ins to the resolvers after it", async () => {
            const resolve = es5.preferMainFields([ "module", "main" ]).resolveId;
            const context = { resolve: (): Promise<any> => Promise.reject(new Error("never asked")) };
            const importer = path.join(dir, "entry.js");

            for (const source of [ "./local", "../up", "/abs/path", "split/es6.js", "@scope/pkg/deep", "node:fs", "\0virtual" ]) {
                assert.isNull(await resolve.call(context, source, importer, {}), source);
            }
        });
    });

    describe("findNonEs5", () => {
        function check(code: string, isModule?: boolean): string {
            return es5.findNonEs5("out.js", code, !!isModule) || "ok";
        }

        it("passes ES5, its trailing commas in literals and the regular expressions it has", () => {
            [
                "var a = 1; function f(b) { return b; } var o = { get x() { return 1; }, set x(v) {} };",
                "var o = [1, 2,]; var p = { a: 1, };",
                "var r = /a+(?:b)(?=c)(?!d)/gim;",
                "var s = \"\\u0061\";",
                "var s = \"\\\\u{1F600}\";",
                "var r = /\\(?<anonymous>/;",
                "var r = /[(?<a]/;",
                "var r = /\\\\k</;",
                "var let = 1, yield = 2, async = 3; var o = { class: 1, new: 2 };"
            ].forEach((code) => {
                assert.equal(check(code), "ok", code);
            });
        });

        it("names the first ES2015 or later construct, and where it is", () => {
            [
                [ "const a = 1;", "const at 1:1" ],
                [ "let a = 1;", "let" ],
                [ "var f = (x) => x;", "an arrow function" ],
                [ "class A {}", "a class" ],
                [ "var s = `t`;", "a template string" ],
                [ "f(...a);", "a spread" ],
                [ "var o = { [k]: 1 };", "a computed property name" ],
                [ "var o = { a };", "a shorthand property" ],
                [ "var o = { m() {} };", "a method shorthand" ],
                [ "for (var x of y) {}", "for...of" ],
                [ "var { a } = o;", "destructuring" ],
                [ "var a, b; [a, b] = [b, a];", "a destructuring assignment" ],
                [ "function* g() { yield 1; }", "a generator" ],
                [ "async function g() {}", "an async function" ],
                [ "function f(a = 1) {}", "a default parameter" ],
                [ "function f(...a) {}", "a rest parameter" ],
                [ "function f(a,) {}", "a trailing comma" ],
                [ "f(a, b,);", "a trailing comma" ],
                [ "var x = a ** 2;", "the ** operator" ],
                [ "var x = a ?? b;", "the ?? operator" ],
                [ "var x = a?.b;", "optional chaining" ],
                [ "import(\"x\");", "a dynamic import()" ],
                [ "var r = /a/u;", "a regular expression flag" ],
                [ "var r = /(?<y>a)\\k<y>/;", "a named group" ],
                [ "var r = /(?<=a)b/;", "lookbehind" ],
                [ "var n = 0b101;", "a binary or octal literal" ],
                [ "var n = 1_000;", "a numeric separator" ],
                [ "var n = 10n;", "a bigint literal" ],
                [ "var s = \"\\u{61}\";", "\\u{...} escape" ],
                [ "var \\u{61}bc = 1;", "\\u{...} escape" ],
                [ "try {} catch {}", "a catch with no binding" ],
                [ "import a from \"a\";", "module syntax" ],
                [ "var a = ;", "a parse error at 1:9" ]
            ].forEach((entry) => {
                assert.includes(check(entry[0]), entry[1], entry[0]);
            });
        });

        it("allows module syntax, alone, in an \"es\" format output", () => {
            assert.equal(check("import a from \"a\"; export var b = a;", true), "ok");
            assert.includes(check("import a from \"a\"; export const b = a;", true), "const");
        });
    });

    describe("failOnNonEs5", () => {
        it("fails a build whose output an ES5 engine cannot parse, saying what and where", async () => {
            write("entry.js", "export var ok = 1;\n");
            write("late.js", "export const late = () => 2;\n");
            write("mixed.js", "import { late } from \"./late.js\";\nexport var both = late;\n");

            assert.isString(await bundle("entry.js", "iife", [ es5.failOnNonEs5() ]));

            let failure: any = null;
            await bundle("mixed.js", "iife", [ es5.failOnNonEs5() ]).catch((e: any) => {
                failure = e;
            });
            assert.isNotNull(failure, "refused");
            assert.includes(failure.message, "is an ES5 build, but holds const");
        });
    });

    // What the check guards, read from what was built: should a package's rollup config stop applying
    // it, or apply it to fewer outputs, ES2015 syntax would ship in these and every other test still pass
    describe("the ES5 builds core and shim/chai shipped", () => {
        [ "core", "shim/chai" ].forEach((pkg) => {
            it(pkg + "'s ES5 outputs hold nothing an ES5 engine cannot parse", function () {
                const files: string[] = [];
                [ path.join("dist", "es5"), path.join("bundle", "es5") ].forEach((folder) => {
                    const root = path.join(REPO, pkg, folder);
                    if (fs.existsSync(root)) {
                        (function walk(dirPath: string) {
                            fs.readdirSync(dirPath, { withFileTypes: true }).forEach((entry) => {
                                const full = path.join(dirPath, entry.name);
                                if (entry.isDirectory()) {
                                    walk(full);
                                } else if (/\.js$/.test(entry.name)) {
                                    files.push(full);
                                }
                            });
                        })(root);
                    }
                });

                if (!files.length) {
                    // Not built here: nothing to read
                    this.skip();
                }

                files.forEach((file) => {
                    // An "es" format output, the mod folder, may hold module syntax and nothing newer
                    const isModule = path.basename(path.dirname(file)) === "mod";
                    const found = es5.findNonEs5(path.relative(REPO, file), fs.readFileSync(file, "utf8"), isModule);
                    assert.isNull(found, path.relative(REPO, file) + ": " + found);
                });
            });
        });
    });
});
