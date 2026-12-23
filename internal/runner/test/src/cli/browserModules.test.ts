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
    browser: [ "--target", "browser", "--reporter", "xunit" ],
    worker: [ "--target", "worker" ],
    noBundle: [ "--target", "browser", "--no-bundle" ]
};

/**
 * How a project's modules find each other in a browser and a worker run of a real Chrome: one with a
 * core/src/index.ts of its own, as tripwire's own repository has, and with text that reads as a require. Run
 * through the built CLI. Skipped when puppeteer is not installed, or has no Chrome.
 */
describe("tripwire cli, the modules of a browser or worker run", function () {
    this.timeout(180000);

    let project: IBuiltCliProject;
    const runs: { [name: string]: ICliRun } = {};

    before(async function (this: ITestContext) {
        const puppeteer = findPuppeteer();
        if (!puppeteer || !fs.existsSync(BUILT_CLI)) {
            console.log("browserModules.test.ts: " + (puppeteer ? "the CLI is not built" : "puppeteer is not installed") + " -- skipping");
            this.skip();
            return;
        }

        project = createBuiltCliProject("browser-modules", puppeteer);
        project.write("package.json", JSON.stringify({ name: "a-project", version: "1.0.0" }));
        project.write("core/package.json", JSON.stringify({ name: "a-project-core", version: "1.0.0" }));
        project.write("core/src/index.ts", "export const own = \"the project's own\";\n");
        project.write("test/helper.ts", "export const loaded = \"the helper\";\n");
        project.write("test/a.test.ts", [
            "import { describe, it, assert } from \"@nevware21/tripwire\";",
            "import { own } from \"../core/src/index\";",
            "import { loaded } from \"./helper\";",
            "describe(\"modules\", () => {",
            "    it(\"loads its own\", () => {",
            "        assert.equal(own, \"the project's own\");",
            "        assert.equal(loaded, \"the helper\");",
            "    });",
            "    it(\"keeps the text of a require\", () => {",
            "        const quoted = \"const helper = require('./helper');\";",
            "        const template = `require(\"./helper\")`;",
            "        assert.equal(quoted.length, 35);",
            "        assert.equal(quoted.substring(15), \"require('./helper');\");",
            "        assert.equal(template.split(\"\\\"\")[1], \"./helper\");",
            "    });",
            "});",
            ""
        ].join("\n"));

        const names = Object.keys(RUNS);
        for (let lp = 0; lp < names.length; lp++) {
            const run = await project.run([ "test/**/*.test.ts" ].concat(RUNS[names[lp]]));
            if (hasNoChrome(run)) {
                console.log("browserModules.test.ts: puppeteer could not start Chrome -- skipping");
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

    Object.keys(RUNS).forEach((name) => {
        it("gives a test tripwire's own module, the project's, and the text it was written with: " + RUNS[name].join(" "), () => {
            assert.equal(runs[name].exitCode, 0, runs[name].text);
            assert.includes(runs[name].text, "Run summary: total=2 passed=2", runs[name].text);
        });
    });

    it("writes the page's report to stdout, and the CLI's own lines to stderr", () => {
        const run = runs.browser;

        assert.match(run.out.trim(), /^(?:<\?xml[^>]*>\s*)?<testsuite [^>]*>[\s\S]*<\/testsuite>$/, run.text);
        assert.includes(run.err, "Run summary: total=2 passed=2");
        assert.includes(run.err, "Launching browser target via Puppeteer...");
    });
});
