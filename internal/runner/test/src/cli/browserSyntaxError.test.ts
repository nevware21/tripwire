/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import { assert, ITestContext } from "@nevware21/tripwire";
import { BUILT_CLI, createBuiltCliProject, findPuppeteer, hasNoChrome, IBuiltCliProject, ICliRun } from "../support/builtCli";

// Each in a Chrome of its own, one after another
const RUNS: { [name: string]: string[] } = {
    browser: [ "--target", "browser" ],
    worker: [ "--target", "worker" ],
    noBundle: [ "--target", "browser", "--no-bundle" ]
};

/**
 * A module with a syntax error, in a browser and a worker run of a real Chrome. One the browser alone finds has
 * its script register none of its modules, so all the page can say is that one is not there, where the CLI says
 * what the node target does; one that TypeScript finds stops the run before there is a page. Run through the
 * built CLI, as the runner's own sources do not have the page's scripts beside them (see cliFromSource.test.ts
 * for the node target's). Skipped when puppeteer is not installed, or has no Chrome.
 */
describe("tripwire cli, a syntax error in a browser or worker run", function () {
    this.timeout(180000);

    let project: IBuiltCliProject;
    let helper = "";
    let unclosed = "";
    const runs: { [name: string]: ICliRun } = {};

    before(async function (this: ITestContext) {
        const puppeteer = findPuppeteer();
        if (!puppeteer || !fs.existsSync(BUILT_CLI)) {
            console.log("browserSyntaxError.test.ts: " + (puppeteer ? "the CLI is not built" : "puppeteer is not installed") + " -- skipping");
            this.skip();
            return;
        }

        project = createBuiltCliProject("syntax-cli", puppeteer);
        project.write("test/a.test.ts", "import { it } from \"@nevware21/tripwire\";\nimport { size } from \"./helper\";\nit(\"never runs\", () => size);\n");

        // Not the test file: the module that has it is found. TypeScript takes a name declared twice for an error of
        // its types, which only --type-check looks for, and emits it
        helper = project.write("test/helper.ts", "export const size: number = 1;\n\nlet once = 1; let once = 2;\n");

        // Lost its last line, and the test in it with that
        unclosed = project.write("test/b.spec.ts", [
            "import { describe, it } from \"@nevware21/tripwire\";",
            "describe(\"unclosed\", () => {",
            "    it(\"one\", () => {",
            "    it(\"two\", () => {",
            "    });",
            "});",
            ""
        ].join("\n"));

        const names = Object.keys(RUNS);
        for (let lp = 0; lp < names.length; lp++) {
            const run = await project.run([ "test/**/*.test.ts" ].concat(RUNS[names[lp]]));
            if (hasNoChrome(run)) {
                console.log("browserSyntaxError.test.ts: puppeteer could not start Chrome -- skipping");
                this.skip();
                return;
            }

            runs[names[lp]] = run;
        }
    });

    after(() => {
        if (project) {
            project.remove();
        }
    });

    function check(name: string) {
        const run = runs[name];

        assert.equal(run.exitCode, 1, run.text);
        assert.includes(run.text, "Failed to load '" + helper + "'\n" + helper + ":3:", run.text);
        assert.includes(run.text, "\nlet once = 1; let once = 2;\n", run.text);
        assert.includes(run.text, "SyntaxError: Identifier 'once' has already been declared", run.text);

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

    it("fails a run of either target for one TypeScript finds, and runs none of what it made of the file", async () => {
        const failed = await Promise.all([ "browser", "worker" ].map((name) => project.run([ "test/**/*.spec.ts" ].concat(RUNS[name]))));

        failed.forEach((run) => {
            assert.equal(run.exitCode, 1, run.text);
            assert.includes(run.text, "Failed to load '" + unclosed + "'\n" + unclosed + ":7:1\n", run.text);
            assert.includes(run.text, "SyntaxError: '}' expected. (TS1005)", run.text);
            assert.includes(run.text, "to match the '{' token here: " + unclosed + ":2:", run.text);
            assert.equal(run.text.indexOf("passing"), -1, run.text);
        });
    });
});
