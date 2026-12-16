/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as path from "path";
import { assert } from "@nevware21/tripwire";
import { _parseArgs } from "../../../src/cli/parseArgs";
import { ITripwireConfig } from "../../../src/interfaces/ITripwireConfig";

/**
 * The server's help page is written by hand, in Markdown the runner ships
 * (src/ux/browser/resources/help/server-help.md), so nothing keeps it in step with the server but
 * these: every API and runner page the browser runner registers, and every route the server has of
 * its own, is one the help describes, and every option the help names is one the CLI takes.
 */
const _runnerRoot = path.resolve(__dirname, "..", "..", "..");
const _help = fs.readFileSync(path.join(_runnerRoot, "src", "ux", "browser", "resources", "help", "server-help.md"), "utf8");
const _browserRunner = fs.readFileSync(path.join(_runnerRoot, "src", "execute", "browserRunner.ts"), "utf8");
const _server = fs.readFileSync(path.join(_runnerRoot, "src", "server", "server.ts"), "utf8");

/** The text from `start` to the first `end` after it, or to the end of the text when there is none. */
function _between(text: string, start: string, end: string): string {
    const from = text.indexOf(start);
    assert.notEqual(from, -1, "no " + start);
    const to = text.indexOf(end, from + start.length);

    return text.substring(from, to === -1 ? text.length : to);
}

/** Each first capture of `re` in `text`. */
function _all(re: RegExp, text: string): string[] {
    const found: string[] = [];
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
        found.push(match[1]);
    }

    return found;
}

describe("the server's help page", () => {
    it("describes every API the browser runner registers", () => {
        const apis = _all(/^\s*"([a-z-]+)":/gm, _between(_browserRunner, "const apis: Record<string, any> = {", "};"));

        assert.isTrue(apis.length >= 5, "found the runner's APIs: " + apis.join(", "));
        apis.concat([ "status" ]).forEach((api) => {
            assert.includes(_help, "`/api/" + api + "`", "/api/" + api);
        });
    });

    it("describes every page of the runner's own", () => {
        const pages = _all(/subPath === "(\/[a-z-]+)"/g, _browserRunner);

        assert.isTrue(pages.length >= 4, "found the runner's pages: " + pages.join(", "));
        pages.concat([ "/help" ]).forEach((page) => {
            assert.includes(_help, "/__tripwire__" + page, page);
        });
        [ "bundle-browser.js", "bundle-worker.js", "runner-client.js", "runner-worker.js" ].forEach((asset) => {
            assert.includes(_help, "/__tripwire__/" + asset, asset);
            assert.includes(_browserRunner + _server, asset, "and still serves " + asset);
        });
    });

    it("describes every route the server has of its own", () => {
        const actions = _all(/name: "([^"]+)",\s*handler:/g, _between(_server, "const builtInActions", "];"))
            .filter((name) => name !== "" && name !== "__tripwire__");

        assert.isTrue(actions.length >= 3, "found the server's routes: " + actions.join(", "));
        actions.forEach((action) => {
            assert.includes(_help, "`" + action + "`", "named among the folders it serves in place of the project's");
            assert.includes(_help, "/" + action + "/", "and described: /" + action + "/...");
        });
    });

    it("names only options the CLI takes", () => {
        const section = _between(_help, "## Options", "\n## ");
        const options = _all(/^\| `(--[a-z-]+)/gm, section).concat(_all(/ \/ `(--[a-z-]+)`/g, section));

        assert.isTrue(options.length >= 6, "found the help's options: " + options.join(", "));
        options.forEach((option) => {
            const bare = _parseArgs([ option, "spec.ts" ], {} as ITripwireConfig);
            const valued = _parseArgs([ option, "127.0.0.1", "spec.ts" ], {} as ITripwireConfig);
            const unsupported = (result: any) => !!result.error && result.error.indexOf("Unsupported option") !== -1;

            assert.isFalse(unsupported(bare) && unsupported(valued), option + " is an option the CLI takes");
        });
    });
});
