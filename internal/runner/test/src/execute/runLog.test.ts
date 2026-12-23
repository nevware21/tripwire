/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { assert } from "@nevware21/tripwire";
import { REPORTER_NAMES } from "../../../src/reporters/createReporter";
import { _logLine, _logStream, _setRunLog } from "../../../src/execute/runLog";

/**
 * Where the CLI's own lines go: apart from a reporter whose output is a document, which is written to stdout for
 * something else to read.
 */
describe("execute run log", () => {
    const org = { log: console.log, error: console.error };
    let out: any[][];
    let err: any[][];

    function where(reporters: string[] | undefined): string {
        out = [];
        err = [];
        console.log = (...args: any[]) => {
            out.push(args);
        };
        console.error = (...args: any[]) => {
            err.push(args);
        };

        try {
            _setRunLog(reporters);
            _logLine("Matched", 2, "file(s)");
        } finally {
            console.log = org.log;
            console.error = org.error;
        }

        assert.deepEqual(out.concat(err), [ [ "Matched", 2, "file(s)" ] ], "printed once, as it was given");
        assert.equal(_logStream(), out.length ? 1 : 2, "and what a process it starts prints goes there too");

        return out.length ? "stdout" : "stderr";
    }

    afterEach(() => {
        _setRunLog([]);
    });

    it("is stdout, unless a reporter writes a document there", () => {
        const documents = REPORTER_NAMES.filter((name) => where([ name ]) === "stderr");

        assert.deepEqual(documents.sort(), [ "doc", "json", "json-stream", "markdown", "tap", "xunit" ]);
        assert.equal(where([]), "stdout");
        assert.equal(where(undefined), "stdout");
        assert.equal(where([ "./my-reporter.js" ]), "stdout", "what a module writes is not known");
    });

    it("is stderr when any of the reporters writes a document", () => {
        assert.equal(where([ "spec", "xunit" ]), "stderr");
        assert.equal(where([ "spec", "dot" ]), "stdout", "and stdout again for the next run");
    });
});
