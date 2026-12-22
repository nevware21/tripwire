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
import { assert, ITestContext } from "@nevware21/tripwire";

const RUNNER_DIR = path.resolve(__dirname, "../../..");
const CLI = path.resolve(RUNNER_DIR, "../../core/bin/tripwire.js");

const TS_CONFIG = {
    compilerOptions: { target: "es2018", module: "commonjs", esModuleInterop: true, skipLibCheck: true, types: [] as string[], lib: [ "es2018" ] },
    include: [ "test/**/*.ts" ]
};

interface IRun {
    exitCode: number;
    text: string;
}

/**
 * A TypeScript preload on the node target, with an enum, which neither Node 18 and 20 nor the type stripping
 * of a later Node can load: it is compiled by the runner's hook, with the project's tsconfig, as the browser
 * and worker compile theirs. Run through the built CLI, in a Node with no hook of its own, as the launcher
 * cliFromSource.test.ts runs the runner's sources through has one, which loaded it either way.
 */
describe("tripwire cli, a TypeScript preload on the node target", function () {
    this.timeout(120000);

    let dir = "";
    let link = "";

    function cli(args: string[]): Promise<IRun> {
        return new Promise((resolve) => {
            execFile(process.execPath, [ CLI ].concat(args), { cwd: dir, maxBuffer: 16 * 1024 * 1024, timeout: 100000 }, (error: any, stdout, stderr) => {
                resolve({
                    exitCode: error ? (typeof error.code === "number" ? error.code : -1) : 0,
                    text: replaceAnsi(stdout + "\n" + stderr, "")
                });
            });
        });
    }

    function write(name: string, text: string) {
        const file = path.join(dir, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text, "utf8");
    }

    before(function (this: ITestContext) {
        if (!fs.existsSync(CLI)) {
            console.log("typedPreload.test.ts: the CLI is not built -- skipping");
            this.skip();
            return;
        }

        dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-typed-preload-")));
        fs.mkdirSync(path.join(dir, "node_modules", "@nevware21"), { recursive: true });
        link = path.join(dir, "node_modules", "@nevware21", "tripwire");
        fs.symlinkSync(path.dirname(require.resolve("@nevware21/tripwire/package.json")), link, "junction");

        write("tsconfig.json", JSON.stringify(TS_CONFIG));
        write("typed-setup.ts", [
            "enum Mode { Ready = 1 }",
            "const ready: number = Mode.Ready;",
            "(globalThis as any).__typedSetup = ready;",
            "console.log(\"typed setup loaded: \" + ready);",
            ""
        ].join("\n"));
        write("test/a.test.ts", [
            "import { it, assert } from \"@nevware21/tripwire\";",
            "it(\"sees what the typed setup set\", () => {",
            "    assert.equal((globalThis as any).__typedSetup, 1);",
            "});",
            ""
        ].join("\n"));
        write("js/plain.test.js", [
            "const { it, assert } = require(\"@nevware21/tripwire\");",
            "it(\"sees what the typed setup set\", () => {",
            "    assert.equal(globalThis.__typedSetup, 1);",
            "});",
            ""
        ].join("\n"));
    });

    after(() => {
        if (dir) {
            // The link first, so that removing the folder can never reach what it points at
            if (link && fs.existsSync(link)) {
                fs.unlinkSync(link);
            }

            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it("compiles it with the project's tsconfig before the TypeScript test files load", async () => {
        const run = await cli([ "test/**/*.test.ts", "--require", "./typed-setup.ts" ]);

        assert.equal(run.exitCode, 0, run.text);
        assert.includes(run.text, "typed setup loaded: 1");
        assert.includes(run.text, "Run summary: total=1 passed=1");
    });

    it("compiles it when every test file is JavaScript", async () => {
        const run = await cli([ "js/**/*.test.js", "--require", "./typed-setup.ts" ]);

        assert.equal(run.exitCode, 0, run.text);
        assert.includes(run.text, "typed setup loaded: 1");
        assert.includes(run.text, "Run summary: total=1 passed=1");
    });
});
