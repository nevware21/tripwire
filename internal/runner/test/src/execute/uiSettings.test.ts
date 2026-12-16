/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { EventEmitter } from "events";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { assert } from "@nevware21/tripwire";
import { getCacheDir } from "../../../src/compile/cacheStore";
import { createUiSettingsApiHandler, createUiSettingsStore } from "../../../src/execute/uiSettings";
import { tempIsTheMachines } from "../support/tempFolder";

/**
 * The interactive page's Appearance choices, kept for a project in its cache directory: each kept
 * with the run's value it was made over, and in effect only while the run still has that value.
 * Each test has a project of its own, with a node_modules for the cache to live in.
 */
describe("execute uiSettings", () => {
    let project: string;

    function file(): string {
        return path.join(project, "node_modules", ".cache", "tripwire", "ui-settings.json");
    }

    function written(): any {
        return JSON.parse(fs.readFileSync(file(), "utf8"));
    }

    /** Runs `fn` with node's fs.renameSync replaced by `rename`, as uiSettings.ts calls it. */
    function withRename(rename: (from: string, to: string) => void, fn: () => void) {
        // The module itself, which the compiled imports read through
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const nodeFs = require("fs");
        const original = nodeFs.renameSync;
        nodeFs.renameSync = rename;
        try {
            fn();
        } finally {
            nodeFs.renameSync = original;
        }
    }

    function busy(code: string): Error {
        const err: any = new Error(code + ": the file is open in another program");
        err.code = code;
        return err;
    }

    beforeEach(() => {
        project = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-ui-settings-"));
        fs.mkdirSync(path.join(project, "node_modules"));
    });

    afterEach(() => {
        fs.rmSync(project, { recursive: true, force: true });
    });

    it("starts with no choices, and keeps each one made, with the run's value it was made over", () => {
        const store = createUiSettingsStore(project, { scheme: "dark" });
        assert.deepEqual(store.chosen(), {});

        assert.deepEqual(store.save({ scheme: "light", zoom: 125 }), { chosen: { scheme: "light", zoom: 125 } });
        assert.deepEqual(store.chosen(), { scheme: "light", zoom: 125 });
        assert.deepEqual(written(), {
            version: 1,
            choices: { scheme: { value: "light", over: "dark" }, zoom: { value: 125, over: 100 } }
        });
    });

    it("forgets a choice of what the run sets anyway, so the run's setting is followed again", () => {
        const store = createUiSettingsStore(project, { scheme: "dark", zoom: 150 });
        store.save({ scheme: "light", vision: "colorblind", zoom: 125 });

        assert.deepEqual(store.save({ scheme: "dark", zoom: 150 }).chosen, { vision: "colorblind" });
        assert.deepEqual(store.save({ vision: "standard" }).chosen, {}, "standard is the page's own default, which the run leaves");
    });

    it("applies a choice only while the run's value is the one it was made over", () => {
        createUiSettingsStore(project, { scheme: "dim" }).save({ scheme: "light", zoom: 80 });

        assert.deepEqual(createUiSettingsStore(project, { scheme: "dim" }).chosen(), { scheme: "light", zoom: 80 }, "the next run, unchanged");
        assert.deepEqual(createUiSettingsStore(project, { scheme: "dark" }).chosen(), { zoom: 80 }, "a run whose theme changed: its theme wins");
        assert.deepEqual(createUiSettingsStore(project, { scheme: "dim", zoom: 125 }).chosen(), { scheme: "light" }, "and likewise its zoom");
        assert.deepEqual(createUiSettingsStore(project, { scheme: "dim" }).chosen(), { scheme: "light", zoom: 80 }, "kept all the while");
    });

    it("ignores a part that does not parse, keeping the others", () => {
        const store = createUiSettingsStore(project, undefined);

        assert.deepEqual(store.save({ scheme: "neon" as any, zoom: 400, vision: "colorblind" }), { chosen: { vision: "colorblind" } });
    });

    it("treats an edited or broken file as no choices, or only the ones that still parse", () => {
        const store = createUiSettingsStore(project, undefined);
        store.save({ vision: "colorblind" });

        fs.writeFileSync(file(), "{ not json", "utf8");
        assert.deepEqual(store.chosen(), {});
        assert.deepEqual(store.save({ zoom: 110 }).chosen, { zoom: 110 }, "a file that is not JSON is replaced by the next save");
        assert.deepEqual(Object.keys(written().choices), [ "zoom" ]);

        fs.writeFileSync(file(), JSON.stringify({
            version: 1,
            choices: { scheme: { value: "sepia", over: "system" }, zoom: { value: 150, over: 100 }, vision: "colorblind", extra: { value: 1, over: 2 } }
        }), "utf8");
        assert.deepEqual(store.chosen(), { zoom: 150 }, "a theme since removed, an entry of the wrong shape and an unknown part are no choices");

        assert.deepEqual(store.save({ scheme: "dark" }).chosen, { scheme: "dark", zoom: 150 });
        assert.deepEqual(written().choices, {
            scheme: { value: "dark", over: "system" },
            zoom: { value: 150, over: 100 },
            extra: { value: 1, over: 2 }
        }, "the part saved replaced, an unknown part kept as it was -- a later tripwire's -- and only an entry of no shape at all dropped");
    });

    it("keeps a choice of a later tripwire's, which this one cannot read, when another part is saved", () => {
        fs.mkdirSync(path.dirname(file()), { recursive: true });
        fs.writeFileSync(file(), JSON.stringify({ version: 1, choices: { scheme: { value: "high-contrast", over: "system" } } }), "utf8");
        const store = createUiSettingsStore(project, undefined);

        assert.deepEqual(store.save({ zoom: 125 }).chosen, { zoom: 125 });
        assert.deepEqual(written().choices.scheme, { value: "high-contrast", over: "system" }, "still there for the tripwire that has that theme");
    });

    it("reads a hand-edited choice as the parser does, so it applies and draws as one made in the page", () => {
        const store = createUiSettingsStore(project, { zoom: 100 });
        store.save({ vision: "colorblind" });
        fs.writeFileSync(file(), JSON.stringify({
            version: 1,
            choices: { scheme: { value: " Dark ", over: "SYSTEM" }, zoom: { value: "150%", over: "100" }, vision: { value: [ "colorblind" ], over: "standard" } }
        }), "utf8");

        assert.deepEqual(store.chosen(), { scheme: "dark", zoom: 150 }, "never \"Dark\" or \"150%\", which would match nothing and draw nothing; an array is no value");
        store.save({ vision: "colorblind" });
        assert.deepEqual(written().choices.vision, { value: "colorblind", over: "standard" }, "the part saved, written as the parser reads it");
    });

    it("leaves alone a file written by a tripwire whose layout it does not know, and keeps nothing over it", () => {
        const later = JSON.stringify({ version: 2, choices: { scheme: { value: "dark", over: "system" } }, more: true });
        fs.mkdirSync(path.dirname(file()), { recursive: true });
        fs.writeFileSync(file(), later, "utf8");
        const store = createUiSettingsStore(project, undefined);

        assert.deepEqual(store.chosen(), {});
        const saved = store.save({ zoom: 125 });
        assert.deepEqual(saved.chosen, {});
        assert.includes(saved.error, "could not be read, or is a later tripwire's");
        assert.equal(fs.readFileSync(file(), "utf8"), later, "unchanged");
    });

    it("saves nothing over a file that is there but cannot be read just now, rather than losing its other choices", () => {
        // A folder where the file belongs: there, and unreadable, as one another program holds can be
        fs.mkdirSync(file(), { recursive: true });
        const store = createUiSettingsStore(project, undefined);

        const saved = store.save({ scheme: "dark" });
        assert.deepEqual(saved.chosen, {});
        assert.includes(saved.error, "could not be read");
        assert.isTrue(fs.statSync(file()).isDirectory(), "untouched");
        assert.deepEqual(fs.readdirSync(path.dirname(file())).filter((name) => /ui-settings/.test(name)), [ "ui-settings.json" ], "nothing left beside it");
    });

    it("writes the file whole, through a file of its own renamed into place", () => {
        const store = createUiSettingsStore(project, undefined);
        store.save({ zoom: 125 });
        assert.deepEqual(fs.readdirSync(path.dirname(file())).filter((name) => /ui-settings/.test(name)), [ "ui-settings.json" ], "nothing left beside it");
    });

    it("tries the rename again while Windows says another program has the file open, and keeps the choice", () => {
        const store = createUiSettingsStore(project, undefined);
        store.save({ zoom: 125 });

        const real = fs.renameSync;
        let attempts = 0;
        withRename((from, to) => {
            attempts++;
            if (attempts < 3) {
                throw busy(attempts === 1 ? "EBUSY" : "EPERM");
            }

            real(from, to);
        }, () => {
            assert.deepEqual(store.save({ scheme: "dark" }), { chosen: { scheme: "dark", zoom: 125 } });
        });

        assert.equal(attempts, 3);
        assert.deepEqual(store.chosen(), { scheme: "dark", zoom: 125 });
    });

    it("says why a choice was not kept when the rename keeps failing, or fails for another reason, and leaves no file behind", () => {
        const store = createUiSettingsStore(project, undefined);
        store.save({ zoom: 125 });

        let attempts = 0;
        withRename(() => {
            attempts++;
            throw busy("EACCES");
        }, () => {
            const saved = store.save({ scheme: "dark" });
            assert.deepEqual(saved.chosen, { zoom: 125 }, "the choices as they were");
            assert.includes(saved.error, "could not be written");
            assert.includes(saved.error, "EACCES");
        });
        assert.equal(attempts, 5, "tried for a moment, then given up");

        attempts = 0;
        withRename(() => {
            attempts++;
            throw busy("ENOSPC");
        }, () => {
            assert.includes(store.save({ scheme: "dark" }).error, "ENOSPC");
        });
        assert.equal(attempts, 1, "not tried again for a failure that waiting cannot fix");

        assert.deepEqual(fs.readdirSync(path.dirname(file())).filter((name) => /ui-settings/.test(name)), [ "ui-settings.json" ], "no temporary file left");
        assert.deepEqual(store.chosen(), { zoom: 125 });
    });

    it("keeps the choices of a project with no node_modules in a cache folder of its own under the temp folder", function () {
        const bare = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-ui-settings-bare-"));
        const cache = getCacheDir(bare);
        try {
            if (cache === null && tempIsTheMachines()) {
                // A Windows service's temp folder is the machine's, where no cache is kept (see
                // cacheStore.ts): nothing of this is reachable here
                this.skip();
            }

            assert.isString(cache, "a cache folder of its own, under " + os.tmpdir());
            assert.isTrue(cache.indexOf(os.tmpdir()) === 0, cache);
            assert.deepEqual(createUiSettingsStore(bare, undefined).save({ scheme: "dark" }), { chosen: { scheme: "dark" } });
            assert.isTrue(fs.existsSync(path.join(cache, "ui-settings.json")));
            assert.deepEqual(createUiSettingsStore(bare, undefined).chosen(), { scheme: "dark" });
        } finally {
            fs.rmSync(bare, { recursive: true, force: true });
            if (cache) {
                fs.rmSync(cache, { recursive: true, force: true });
            }
        }
    });

    describe("createUiSettingsApiHandler", () => {
        // The themes each POST asked the store to keep, and what the store answers
        let kept: any[];
        let failWith: string | undefined;
        const store: any = {
            chosen: () => ({}),
            save: (theme: any) => {
                kept.push(theme);
                return failWith ? { chosen: { scheme: "light" }, error: failWith } : { chosen: theme };
            }
        };

        beforeEach(() => {
            kept = [];
            failWith = undefined;
        });

        /** POSTs `body` to `handler`, as the server hands it a request it has already let through. */
        function postTo(handler: (request: any) => any, body: any): Promise<{ status: number, body: any }> {
            return new Promise((resolve) => {
                const req: any = new EventEmitter();
                req.headers = {};
                const res: any = {
                    statusCode: 0,
                    setHeader: () => { /* not read */ },
                    end: (text: string) => resolve({ status: res.statusCode, body: JSON.parse(text) })
                };
                handler({ req: req, res: res, method: { name: "POST", isGet: false, isPost: true } });
                req.emit("data", JSON.stringify(body));
                req.emit("end");
            });
        }

        it("answers 503 and the choices still in effect when they could not be kept", async () => {
            failWith = "they could not be written to ui-settings.json: ENOSPC";
            const res = await postTo(createUiSettingsApiHandler(store), { zoom: 125 });
            assert.equal(res.status, 503);
            assert.deepEqual(res.body, { error: "the Appearance choices were not kept: they could not be written to ui-settings.json: ENOSPC", chosen: { scheme: "light" } });
        });

        it("drops a part a send numbered no later than the last from its page already set", async () => {
            const handler = createUiSettingsApiHandler(store);
            await postTo(handler, { page: "p", seq: 2, choices: { zoom: 150 } });
            await postTo(handler, { page: "p", seq: 2, choices: { zoom: 110, vision: "colorblind" } });
            assert.deepEqual(kept, [ { zoom: 150 }, { vision: "colorblind" } ], "the same number again sets only what it has not set");
        });

        it("keeps, as it arrives, a send whose page is not a short name of its own", async () => {
            const handler = createUiSettingsApiHandler(store);
            for (const page of [ "__proto__", "constructor", "x".repeat(65), "", 7 ]) {
                kept = [];
                await postTo(handler, { page: page, seq: 5, choices: { zoom: 150 } });
                await postTo(handler, { page: page, seq: 1, choices: { zoom: 125 } });
                assert.deepEqual(kept, [ { zoom: 150 }, { zoom: 125 } ], JSON.stringify(page) + ": no numbers to go by");
            }

            kept = [];
            await postTo(handler, { page: "p", seq: "10", choices: { zoom: 150 } });
            await postTo(handler, { page: "p", seq: null, choices: { zoom: 125 } });
            assert.deepEqual(kept, [ { zoom: 150 }, { zoom: 125 } ], "nor a send whose number is not one");
        });

        it("forgets the page that first sent once it remembers too many, never the others", async () => {
            const handler = createUiSettingsApiHandler(store);
            await postTo(handler, { page: "first", seq: 10, choices: { zoom: 150 } });
            await postTo(handler, { page: "second", seq: 10, choices: { zoom: 150 } });
            for (let lp = 0; lp < 255; lp++) {
                await postTo(handler, { page: "page" + lp, seq: 1, choices: { scheme: "dark" } });
            }

            kept = [];
            await postTo(handler, { page: "second", seq: 1, choices: { zoom: 125 } });
            assert.deepEqual(kept, [ {} ], "a page still remembered: its late send changes nothing");
            await postTo(handler, { page: "first", seq: 1, choices: { zoom: 125 } });
            assert.deepEqual(kept, [ {}, { zoom: 125 } ], "the first page, forgotten, is numbered afresh");
        });
    });
});
