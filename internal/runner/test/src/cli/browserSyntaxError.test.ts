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

// Each in a Chrome of its own, one after another
const RUNS: { [name: string]: string[] } = {
    browser: [ "--target", "browser" ],
    worker: [ "--target", "worker" ],
    noBundle: [ "--target", "browser", "--no-bundle" ]
};

interface IRun {
    exitCode: number;
    text: string;
}

/**
 * A module with a syntax error, in a browser and a worker run of a real Chrome: the script that has it registers
 * none of its modules, so all the page can say is that one is not there, where the CLI says what the node target
 * does. Run through the built CLI, as the runner's own sources do not have the page's scripts beside them (see
 * cliFromSource.test.ts for the node target's). Skipped when puppeteer is not installed, or has no Chrome.
 */
describe("tripwire cli, a syntax error in a browser or worker run", function () {
    this.timeout(180000);

    let dir = "";
    let helper = "";
    const runs: { [name: string]: IRun } = {};

    function cli(args: string[]): Promise<IRun> {
        return new Promise((resolve) => {
            execFile(process.execPath, [ CLI ].concat(args), { cwd: dir, maxBuffer: 16 * 1024 * 1024, timeout: 150000 }, (error: any, stdout, stderr) => {
                resolve({
                    exitCode: error ? (typeof error.code === "number" ? error.code : -1) : 0,
                    text: replaceAnsi(stdout + "\n" + stderr, "")
                });
            });
        });
    }

    before(async function (this: ITestContext) {
        let puppeteer = "";
        try {
            puppeteer = path.dirname(require.resolve("puppeteer/package.json"));
        } catch (e) {
            // Not installed
        }

        if (!puppeteer || !fs.existsSync(CLI)) {
            console.log("browserSyntaxError.test.ts: " + (puppeteer ? "the CLI is not built" : "puppeteer is not installed") + " -- skipping");
            this.skip();
            return;
        }

        dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-syntax-cli-")));
        fs.mkdirSync(path.join(dir, "node_modules", "@nevware21"), { recursive: true });
        fs.mkdirSync(path.join(dir, "test"));
        fs.symlinkSync(path.dirname(require.resolve("@nevware21/tripwire/package.json")), path.join(dir, "node_modules", "@nevware21", "tripwire"), "junction");
        fs.symlinkSync(puppeteer, path.join(dir, "node_modules", "puppeteer"), "junction");
        fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify(TS_CONFIG), "utf8");
        fs.writeFileSync(path.join(dir, "test", "a.test.ts"), "import { it } from \"@nevware21/tripwire\";\nimport { size } from \"./helper\";\nit(\"never runs\", () => size);\n", "utf8");

        // Not the test file: the module that has it is found
        helper = path.join(dir, "test", "helper.ts");
        fs.writeFileSync(helper, "export const size: number = 1;\n\nconst = 5;\n", "utf8");

        const names = Object.keys(RUNS);
        for (let lp = 0; lp < names.length; lp++) {
            const run = await cli([ "test/**/*.test.ts" ].concat(RUNS[names[lp]]));
            if (/Puppeteer found no Chrome|Chrome could not be started/.test(run.text)) {
                console.log("browserSyntaxError.test.ts: puppeteer could not start Chrome -- skipping");
                this.skip();
                return;
            }

            runs[names[lp]] = run;
        }
    });

    after(() => {
        if (dir) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    function check(name: string) {
        const run = runs[name];

        assert.equal(run.exitCode, 1, run.text);
        assert.includes(run.text, "Failed to load '" + helper + "'\n" + helper + ":3:8\nconst = 5;\n       ^\n\nSyntaxError: Unexpected token ';'", run.text);

        // Nor is what the page saw printed above it: the module that did not register, or the script that did not load
        assert.equal(run.text.indexOf("Cannot find module"), -1, run.text);
        assert.equal(run.text.indexOf("worker module script"), -1, run.text);
    }

    it("says where it is in a browser run, rather than that tripwire's own module is not there", () => {
        check("browser");
    });

    it("says where it is in a worker run, whose error has no place", () => {
        check("worker");
    });

    it("says where it is in a browser run of a script for each module, rather than that the module is not there", () => {
        check("noBundle");
    });
});
