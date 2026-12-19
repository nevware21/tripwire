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
import { arrForEach, arrMap } from "@nevware21/ts-utils";
import { _preloadModules } from "../../../src/execute/preloadModules";
import { _isUserError, _userErrorFiles, _userErrorHints } from "../../../src/internal/userError";

/**
 * `--require` / `--file` values are loaded before any test file: as a module resolved from the working
 * directory first, then as a path relative to it.
 */
describe("execute preload modules", () => {
    let tempDir: string;

    before(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-preload-"));
    });

    after(() => {
        try {
            fs.rmSync(tempDir, { recursive: true, force: true });
        } catch (e) {
            // best effort cleanup
        }
    });

    it("loads a module that resolves from the working directory", () => {
        // A built-in resolves from anywhere, which keeps this independent of what is installed
        _preloadModules(["path", "os"], tempDir);
    });

    it("falls back to a path relative to the working directory", () => {
        const marker = path.join(tempDir, "preload-marker.js");
        fs.writeFileSync(marker, "global.__tripwirePreloadMarker__ = (global.__tripwirePreloadMarker__ || 0) + 1;\n", "utf8");

        try {
            _preloadModules(["./preload-marker.js"], tempDir);
            assert.equal((global as any).__tripwirePreloadMarker__, 1, "the file was executed");

            _preloadModules(["preload-marker.js"], tempDir);
            assert.equal((global as any).__tripwirePreloadMarker__, 1, "a module is only ever loaded once");
        } finally {
            delete (global as any).__tripwirePreloadMarker__;
        }
    });

    it("does nothing for an empty list", () => {
        _preloadModules([], tempDir);
    });

    it("reports a module that can be resolved neither way as a user error with a hint", () => {
        let caught: any = null;
        try {
            _preloadModules(["./does-not-exist-anywhere.js"], tempDir);
        } catch (e) {
            caught = e;
        }

        assert.isNotNull(caught, "the failure is reported");
        assert.isTrue(_isUserError(caught), "it is a user error, not a runner fault");
        assert.includes(caught.message, "Failed to preload './does-not-exist-anywhere.js'");
        const hints = _userErrorHints(caught);
        assert.equal(hints.length, 1);
        assert.includes(hints[0], "resolved as a module first, then as a path relative to");
        assert.includes(hints[0], tempDir.replace(/\\/g, "/"));
        assert.deepEqual(_userErrorFiles(caught), [], "there is no file a change could put right");
    });

    it("names the file of a module that throws, for a watch to wait on", () => {
        const broken = path.join(tempDir, "preload-broken.js");
        fs.writeFileSync(broken, "throw new Error(\"broken as it loads\");\n", "utf8");

        arrForEach([ "./preload-broken.js", "preload-broken.js" ], (name) => {
            let caught: any = null;
            try {
                _preloadModules([name], tempDir);
            } catch (e) {
                caught = e;
            }

            assert.includes(caught.message, "Failed to preload '" + name + "'");
            assert.includes(caught.message, "broken as it loads");
            assert.includes(arrMap(_userErrorFiles(caught), (file) => fs.realpathSync(file)), fs.realpathSync(broken));
        });
    });

    it("runs a file that throws as it loads only the once", () => {
        const counted = path.join(tempDir, "preload-counted.js");
        fs.writeFileSync(counted, "global.__tripwirePreloadRuns__ = (global.__tripwirePreloadRuns__ || 0) + 1;\nthrow new Error(\"broken after counting\");\n", "utf8");

        try {
            let caught: any = null;
            try {
                _preloadModules(["./preload-counted.js"], tempDir);
            } catch (e) {
                caught = e;
            }

            assert.includes(caught && caught.message, "broken after counting");
            assert.equal((global as any).__tripwirePreloadRuns__, 1, "its top-level code ran once");
            assert.equal(_userErrorFiles(caught).length, 1, "the file is named once");
        } finally {
            delete (global as any).__tripwirePreloadRuns__;
        }
    });

    it("reports the error of a package that throws as it loads, not that its name is no path", () => {
        // As a register module, such as ts-node/register, does when a package it needs is missing
        const pkgDir = path.join(tempDir, "node_modules", "preload-broken-pkg");
        fs.mkdirSync(pkgDir, { recursive: true });
        fs.writeFileSync(path.join(pkgDir, "register.js"), "throw new Error(\"a package it needs is missing\");\n", "utf8");

        let caught: any = null;
        try {
            _preloadModules(["preload-broken-pkg/register"], tempDir);
        } catch (e) {
            caught = e;
        }

        assert.isTrue(_isUserError(caught), "it is a user error, not a runner fault");
        assert.includes(caught.message, "Failed to preload 'preload-broken-pkg/register'");
        assert.includes(caught.message, "a package it needs is missing");
        assert.equal(caught.message.indexOf("Cannot find module"), -1, "the path tried after it is not reported");
        assert.deepEqual(_userErrorHints(caught), [], "where it was looked for is no help: it was found");
        assert.deepEqual(arrMap(_userErrorFiles(caught), (file) => fs.realpathSync(file)), [ fs.realpathSync(path.join(pkgDir, "register.js")) ]);
    });
});
