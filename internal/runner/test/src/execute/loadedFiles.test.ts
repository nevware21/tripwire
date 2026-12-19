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
import { createRequire } from "module";
import { assert } from "@nevware21/tripwire";
import { ILoadedFiles, trackLoadedFiles } from "../../../src/execute/loadedFiles";

const nativeRequire = createRequire(__filename);
const nodeModule = nativeRequire("module");

/**
 * The files a run loaded, or tried to, which a --watch run of the node target waits on when one of them
 * stopped it: Node's require cache has none of those that failed.
 */
describe("execute loaded files", () => {
    let dir: string;
    let orgResolve: any;
    let loaded: ILoadedFiles;

    function write(name: string, text: string): string {
        const file = path.join(dir, name);
        fs.writeFileSync(file, text, "utf8");

        return file;
    }

    beforeEach(() => {
        dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-loaded-")));
        orgResolve = nodeModule._resolveFilename;
    });

    afterEach(() => {
        if (loaded) {
            loaded.stop();
        }

        nodeModule._resolveFilename = orgResolve;
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it("has those that threw as they loaded, which the require cache does not", () => {
        const fine = write("fine.js", "exports.fine = true;\n");
        const broken = write("broken.js", "require(\"./fine\");\nthrow new Error(\"broken as it loads\");\n");
        const entry = write("entry.js", "require(\"os\");\nrequire(\"./broken\");\n");

        loaded = trackLoadedFiles();
        assert.throws(() => nativeRequire(entry), "broken as it loads");

        assert.deepEqual(loaded.files, [ entry, "os", broken, fine ]);
        assert.isUndefined(nativeRequire.cache[entry]);
        assert.isUndefined(nativeRequire.cache[broken]);
        assert.isObject(nativeRequire.cache[fine]);
    });

    it("adds no frame to the stack of what a file throws", () => {
        const entry = write("entry.js", "throw new Error(\"broken as it loads\");\n");
        // The frames from the file's own down to the call made here, which a function the tracker wrapped on the
        // way would add one to. Each of them, and as many as there are: V8 keeps ten, which the frames of the
        // test run below them fill, so a count of the stack's lines was the same with a frame more
        const loadingFrames = (): string[] => {
            const limit = Error.stackTraceLimit;
            Error.stackTraceLimit = Infinity;
            try {
                nativeRequire(entry);
            } catch (e: any) {
                const lines: string[] = e.stack.split("\n");
                const here = lines.findIndex((line) => line.indexOf("loadingFrames") !== -1);
                assert.isAbove(here, 1, "the call made here is on the stack, below the file's own frame: " + e.stack);

                return lines.slice(0, here + 1);
            } finally {
                Error.stackTraceLimit = limit;
            }

            return [];
        };

        const plain = loadingFrames();
        assert.includes(plain[1], "entry.js:1:", "the file's own frame comes first");

        loaded = trackLoadedFiles();

        assert.deepEqual(loadingFrames(), plain);
    });

    it("leaves a module that is not found to fail as it would", () => {
        loaded = trackLoadedFiles();

        assert.throws(() => nativeRequire(path.join(dir, "missing.js")), "Cannot find module");
        assert.deepEqual(loaded.files, []);
    });

    it("puts Node's own back as it is stopped, unless another has been put over it", () => {
        const entry = write("entry.js", "exports.entry = true;\n");

        loaded = trackLoadedFiles();
        assert.notStrictEqual(nodeModule._resolveFilename, orgResolve);
        loaded.stop();
        assert.strictEqual(nodeModule._resolveFilename, orgResolve);

        loaded = trackLoadedFiles();
        const tracking = nodeModule._resolveFilename;
        const over = function (this: any) {
            // eslint-disable-next-line prefer-rest-params
            return tracking.apply(this, arguments);
        };
        nodeModule._resolveFilename = over;
        loaded.stop();

        assert.strictEqual(nodeModule._resolveFilename, over);
        assert.isTrue(nativeRequire(entry).entry);
        assert.deepEqual(loaded.files, [], "it notes nothing more");
    });
});
