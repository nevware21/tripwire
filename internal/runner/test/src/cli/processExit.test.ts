/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import { assert, ITestContext } from "@nevware21/tripwire";
import { BUILT_CLI, createBuiltCliProject, IBuiltCliProject, ICliRun } from "../support/builtCli";

const PASSING = "const { describe, it } = require(\"@nevware21/tripwire\");\ndescribe(\"other\", () => {\n    it(\"passes\", () => {\n    });\n});\n";

/**
 * What only a process of the CLI's own shows: the code it exits with when something ends it before its run is
 * over, and what a redirect of its stdout has in it. Run through the built CLI, one process for each.
 */
describe("tripwire cli, the end of its process", function () {
    this.timeout(120000);

    let project: IBuiltCliProject;

    before(function (this: ITestContext) {
        if (!fs.existsSync(BUILT_CLI)) {
            console.log("processExit.test.ts: the CLI is not built -- skipping");
            this.skip();
            return;
        }

        project = createBuiltCliProject("process-exit");
        project.write("package.json", "{}");
        project.write("never/a.test.js", [
            "const { describe, it, before, after } = require(\"@nevware21/tripwire\");",
            "describe(\"never\", function () {",
            "    this.timeout(0);",
            "    it(\"waits for nothing\", () => new Promise(() => {}));",
            "    it(\"is never called back\", (done) => {});",
            "    it(\"runs all the same\", () => {});",
            "    after(() => console.log(\"torn down\"));",
            "});",
            "describe(\"never set up\", function () {",
            "    this.timeout(0);",
            "    before(() => new Promise(() => {}));",
            "    it(\"cannot run\", () => {});",
            "});",
            ""
        ].join("\n"));
        project.write("never/b.test.js", PASSING);
        project.write("exits/a.test.js", [
            "const { describe, it } = require(\"@nevware21/tripwire\");",
            "describe(\"exits\", () => {",
            "    it(\"fails\", () => {",
            "        throw new Error(\"failed before it\");",
            "    });",
            "    it(\"ends the process\", () => process.exit());",
            "    it(\"is never reached\", () => {});",
            "});",
            ""
        ].join("\n"));
        project.write("loads/a.test.js", "process.exit(0);\n");
        project.write("report/a.test.js", [
            "const { describe, it } = require(\"@nevware21/tripwire\");",
            "describe(\"report\", () => {",
            "    it(\"passes\", () => {});",
            "    it(\"fails\", () => {",
            "        throw new Error(\"a < b\");",
            "    });",
            "});",
            ""
        ].join("\n"));
    });

    after(() => {
        if (project) {
            project.remove();
        }
    });

    function checkNever(run: ICliRun) {
        const reason = "Never finished: nothing is left that could end it, and it has no time limit";

        assert.equal(run.exitCode, 1, run.text);
        assert.includes(run.out, "Run summary: total=5 passed=2 failed=2", run.text);
        assert.includes(run.out, "torn down", "its suite is finished as any other is");
        assert.includes(run.out, "Hook failures (1 hook):", run.text);
        assert.isTrue(run.text.split(reason).length > 3, "each of the three says why: " + run.text);
        assert.equal(run.text.indexOf("Uncaught error: Never finished"), -1, "nothing threw it");
    }

    it("fails a test, or a hook, that nothing can end and has no time limit, and runs the rest", async () => {
        checkNever(await project.run([ "never/*.test.js", "--no-server" ]));
    });

    it("fails a run that a test ends with process.exit(), naming the test", async () => {
        const runs = await Promise.all([ project.run([ "exits/*.test.js", "--no-server" ]), project.run([ "loads/*.test.js", "--no-server" ]) ]);

        assert.equal(runs[0].exitCode, 1, runs[0].text);
        assert.includes(runs[0].err, "Run failed: the process ended before the run did, during exits > ends the process. Something may have called process.exit().");
        assert.equal(runs[1].exitCode, 1, runs[1].text);
        assert.includes(runs[1].err, "Run failed: the process ended before the run did, before the tests started.");
    });

    it("exits as a failure with no arguments and no test files in its config, saying what to give it", async () => {
        const run = await project.run([]);

        assert.equal(run.exitCode, 1, run.text);
        assert.includes(run.err, "No tests to run");
        assert.includes(run.out, "tripwire [options] <glob...>");
    });

    it("writes nothing but the document to stdout with a reporter of one, so that a redirect is a file of it", async () => {
        const names = [ "xunit", "json", "json-stream", "tap" ];
        const runs = await Promise.all(names.map((name) => project.run([ "report/*.test.js", "--reporter", name ])));

        runs.forEach((run, idx) => {
            assert.equal(run.exitCode, 1, run.text);
            assert.includes(run.err, "Matched 1 file(s)", names[idx]);
            assert.includes(run.err, "Run summary: total=2 passed=1 failed=1", names[idx]);
            assert.equal(run.out.indexOf("Run summary"), -1, names[idx]);
        });

        const xunit = runs[0].out.trim();
        assert.match(xunit, /^(?:<\?xml[^>]*>\s*)?<testsuite [^>]*>[\s\S]*<\/testsuite>$/);
        assert.includes(xunit, "a &lt; b");

        assert.equal(JSON.parse(runs[1].out).stats.failures, 1);
        runs[2].out.trim().split("\n").forEach((line) => assert.isArray(JSON.parse(line)));
        runs[3].out.trim().split("\n").forEach((line) => assert.match(line, /^(?:TAP version|\d+\.\.\d+|ok |not ok |# |\s)/));
    });

    it("keeps its own lines on stdout with a reporter for people to read", async () => {
        const run = await project.run([ "report/*.test.js", "--reporter", "dot" ]);

        assert.includes(run.out, "Matched 1 file(s)", run.text);
        assert.includes(run.out, "Run summary: total=2 passed=1 failed=1");
    });

    it("type-checks .mts and .cts test files, which Node itself loads", async () => {
        project.write("tsconfig.json", JSON.stringify({
            compilerOptions: { target: "es2018", module: "commonjs", esModuleInterop: true, skipLibCheck: true, types: [], lib: [ "es2018" ] },
            include: [ "typed/**/*" ]
        }));
        project.write("typed/a.test.mts", "export const count: number = \"not a number\";\n");
        project.write("tsconfig.checked.json", JSON.stringify({ extends: "./tsconfig.json", include: [ "checked/**/*" ] }));
        project.write("checked/ok.ts", "export const count: number = 1;\n");
        project.write("outside/b.test.cts", "export const count: number = 1;\n");

        const runs = await Promise.all([
            project.run([ "typed/*.test.mts", "--strict-type-check" ]),
            project.run([ "outside/*.test.cts", "--strict-type-check", "-p", "tsconfig.checked.json" ])
        ]);

        assert.equal(runs[0].exitCode, 1, runs[0].text);
        assert.includes(runs[0].err, "TypeScript compile failed with 1 error(s)", runs[0].text);
        assert.includes(runs[0].err, "a.test.mts");
        assert.equal(runs[1].exitCode, 1, runs[1].text);
        assert.includes(runs[1].err, "Type-check scope: ", "one the project leaves out is named");
        assert.includes(runs[1].err, "b.test.cts");
    });
});
