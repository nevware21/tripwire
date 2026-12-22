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
import { createPromise } from "@nevware21/ts-async";
import { arrForEach, objAssign, scheduleTimeout } from "@nevware21/ts-utils";
import { assert, ITestContext } from "@nevware21/tripwire";
import {
    buildInfoPath, checkProgramManifest, createProgramManifest, emitCacheKey, getCacheDir, hashFile, hashText,
    lockSignatures, optionsFingerprint, pruneEmitCache, readEmitCache, readProgramManifest, resetCacheDirs, rootsKey,
    writeEmitCache, writeProgramManifest
} from "../../../src/compile/cacheStore";
import { tempIsTheMachines } from "../support/tempFolder";

function _tempDir(name: string): string {
    const dir = path.join(os.tmpdir(), "tripwire-cachestore-test", name + "-" + process.pid + "-" + Math.random().toString(36).substring(2));
    fs.mkdirSync(dir, { recursive: true });

    return dir;
}

function _rm(dir: string): void {
    try {
        fs.rmSync(dir, { recursive: true, force: true });
    } catch (e) {
        // Best effort -- a leftover temp directory is not worth failing a test over.
    }
}

/**
 * Resolves once a file changed in `dir` gets a later change time than `ctimeMs`. Linux stamps a
 * file's times from a clock that moves a tick, a few milliseconds, at a time, so a file changed
 * within the tick its times were read in keeps the change time it had.
 */
function _pastChangeTime(dir: string, ctimeMs: number): Promise<void> {
    const probe = path.join(dir, "change-time-probe");

    return createPromise<void>((resolve) => {
        const check = () => {
            // A new file each time, whose change time is when it was made
            fs.rmSync(probe, { force: true });
            fs.writeFileSync(probe, "", "utf8");
            if (fs.statSync(probe).ctimeMs > ctimeMs) {
                fs.rmSync(probe, { force: true });
                resolve();
            } else {
                scheduleTimeout(check, 1);
            }
        };

        check();
    }) as any;
}

describe("compile cacheStore", () => {

    describe("hashText", () => {
        it("should be stable for the same input", () => {
            assert.equal(hashText("some text"), hashText("some text"));
        });

        it("should differ for different input", () => {
            assert.notEqual(hashText("some text"), hashText("some text "));
        });
    });

    describe("optionsFingerprint", () => {
        it("should not depend on the order the options were written in", () => {
            const a = optionsFingerprint("5.2.2", { target: 1, module: 1, strict: true });
            const b = optionsFingerprint("5.2.2", { strict: true, module: 1, target: 1 });

            assert.equal(a, b);
        });

        it("should change when an option value changes", () => {
            const a = optionsFingerprint("5.2.2", { target: 1 });
            const b = optionsFingerprint("5.2.2", { target: 2 });

            assert.notEqual(a, b, "a different target must not reuse the same cache entries");
        });

        it("should change when an option is added", () => {
            const a = optionsFingerprint("5.2.2", { target: 1 });
            const b = optionsFingerprint("5.2.2", { target: 1, preserveConstEnums: true });

            assert.notEqual(a, b);
        });

        it("should change when the compiler version changes", () => {
            const a = optionsFingerprint("5.2.2", { target: 1 });
            const b = optionsFingerprint("5.3.0", { target: 1 });

            assert.notEqual(a, b, "the same options under a different compiler can emit different code");
        });

        it("should tolerate an unserialisable option value", () => {
            const circular: any = {};
            circular.self = circular;

            // The value cannot be described, so it must not be *mistaken* for a value that can be --
            // a miss is fine, a false hit is not.
            assert.isString(optionsFingerprint("5.2.2", { weird: circular }));
        });
    });

    describe("emitCacheKey", () => {
        it("should change with the source text", () => {
            const fingerprint = optionsFingerprint("5.2.2", { target: 1 });

            assert.notEqual(emitCacheKey("/p/a.ts", "let a = 1;", fingerprint), emitCacheKey("/p/a.ts", "let a = 2;", fingerprint));
        });

        it("should change with the options fingerprint", () => {
            const source = "let a = 1;";

            assert.notEqual(
                emitCacheKey("/p/a.ts", source, optionsFingerprint("5.2.2", { target: 1 })),
                emitCacheKey("/p/a.ts", source, optionsFingerprint("5.2.2", { target: 2 })));
        });

        it("should change with the file name, because the output names the file", () => {
            // The hook forces inlineSourceMap/inlineSources, so identical text at two paths emits
            // two genuinely different files -- each inline map names its own source. Sharing one
            // entry sent the second file's stack frames and coverage to the first file's name.
            const fingerprint = optionsFingerprint("5.2.2", { target: 1 });
            const source = "export {};";

            assert.notEqual(
                emitCacheKey("/p/a/foo.ts", source, fingerprint),
                emitCacheKey("/p/a/bar.ts", source, fingerprint),
                "two names in one directory must not share an entry");
            assert.notEqual(
                emitCacheKey("/p/a/foo.ts", source, fingerprint),
                emitCacheKey("/p/b/foo.ts", source, fingerprint),
                "the same name in two directories must not share an entry");
            assert.notEqual(
                emitCacheKey("/p/a/foo.ts", source, fingerprint),
                emitCacheKey("/p/a/foo.tsx", source, fingerprint),
                "extensions that emit differently must not share an entry");
        });

        it("should be stable for the same file, text and options", () => {
            const fingerprint = optionsFingerprint("5.2.2", { target: 1 });

            assert.equal(
                emitCacheKey("/p/a/foo.ts", "let a = 1;", fingerprint),
                emitCacheKey("/p/a/foo.ts", "let a = 1;", fingerprint));
        });
    });

    describe("read / write", () => {
        it("should round-trip an entry", () => {
            const dir = _tempDir("roundtrip");
            try {
                const key = emitCacheKey("/p/a.ts", "let a = 1;", "fp");
                assert.isNull(readEmitCache(dir, key), "nothing stored yet");

                writeEmitCache(dir, key, "var a = 1;");
                assert.equal(readEmitCache(dir, key), "var a = 1;");
            } finally {
                _rm(dir);
            }
        });

        it("should preserve output containing the completion marker's own text", () => {
            const dir = _tempDir("marker");
            try {
                const key = emitCacheKey("/p/a.ts", "marker", "fp");
                const text = "var a = 1;\n//# tripwireEmitCacheComplete\nvar b = 2;";

                writeEmitCache(dir, key, text);
                assert.equal(readEmitCache(dir, key), text, "only the trailing marker terminates an entry");
            } finally {
                _rm(dir);
            }
        });

        it("should treat a truncated entry as a miss", () => {
            const dir = _tempDir("truncated");
            try {
                const key = emitCacheKey("/p/a.ts", "let a = 1;", "fp");
                writeEmitCache(dir, key, "var a = 1;");

                const stored = path.join(dir, "emit", key.substring(0, 2), key.substring(2) + ".js");
                const full = fs.readFileSync(stored, "utf8");
                fs.writeFileSync(stored, full.substring(0, full.length - 10), "utf8");

                assert.isNull(readEmitCache(dir, key), "a half-written entry must never be executed");
            } finally {
                _rm(dir);
            }
        });

        it("should treat an unreadable or absent entry as a miss", () => {
            const dir = _tempDir("absent");
            try {
                assert.isNull(readEmitCache(dir, emitCacheKey("/p/a.ts", "nothing here", "fp")));
                assert.isNull(readEmitCache(null, emitCacheKey("/p/a.ts", "nothing here", "fp")));
            } finally {
                _rm(dir);
            }
        });

        it("should ignore a write when there is no cache directory", () => {
            // No directory is a supported state, not an error: the run simply does not cache.
            writeEmitCache(null, "key", "var a = 1;");
            assert.isNull(readEmitCache(null, "key"));
        });

        it("should give up quietly when the cache directory cannot be created", () => {
            const dir = _tempDir("blocked");
            try {
                // A file where the cache directory would go
                const blocked = path.join(dir, "cache");
                fs.writeFileSync(blocked, "not a directory", "utf8");
                const key = emitCacheKey("/p/a.ts", "let a = 1;", "fp");

                writeEmitCache(blocked, key, "var a = 1;");
                writeProgramManifest(blocked, "/p/tsconfig.json", createProgramManifest("fp", [], [], [], false));

                assert.isNull(readEmitCache(blocked, key));
                assert.equal(fs.readFileSync(blocked, "utf8"), "not a directory");
            } finally {
                _rm(dir);
            }
        });

        it("should not leave temporary files behind", () => {
            const dir = _tempDir("notemp");
            try {
                const key = emitCacheKey("/p/a.ts", "let a = 1;", "fp");
                writeEmitCache(dir, key, "var a = 1;");

                const entries = fs.readdirSync(path.join(dir, "emit", key.substring(0, 2)));
                const temps = entries.filter((name) => name.indexOf(".tmp") !== -1);

                assert.deepEqual(temps, []);
            } finally {
                _rm(dir);
            }
        });
    });

    describe("pruneEmitCache", () => {
        const DAY = 24 * 60 * 60 * 1000;

        function _age(dir: string, key: string, ageMs: number, now: number): void {
            const entry = path.join(dir, "emit", key.substring(0, 2), key.substring(2) + ".js");
            const when = new Date(now - ageMs);
            fs.utimesSync(entry, when, when);
        }

        it("should remove entries not read within the age limit and keep the rest", () => {
            const dir = _tempDir("prune");
            try {
                const now = Date.now();
                const stale = hashText("stale");
                const fresh = hashText("fresh");
                writeEmitCache(dir, stale, "// stale");
                writeEmitCache(dir, fresh, "// fresh");
                _age(dir, stale, 8 * DAY, now);
                _age(dir, fresh, 1 * DAY, now);

                assert.equal(pruneEmitCache(dir, now, 7 * DAY, 0), 1);
                assert.isNull(readEmitCache(dir, stale), "the stale entry should be gone");
                assert.equal(readEmitCache(dir, fresh), "// fresh", "the fresh entry should survive");
            } finally {
                _rm(dir);
            }
        });

        it("should treat a read as keeping an entry alive", () => {
            // Entries are keyed by content and never rewritten, so a read is the only thing that can
            // distinguish a file loaded on every run from one orphaned by an edit.
            const dir = _tempDir("prune-touch");
            try {
                const now = Date.now();
                const key = hashText("read often");
                writeEmitCache(dir, key, "// live");
                _age(dir, key, 30 * DAY, now);

                assert.equal(readEmitCache(dir, key), "// live");
                assert.equal(pruneEmitCache(dir, now, 7 * DAY, 0), 0, "an entry read just now must not be pruned");
            } finally {
                _rm(dir);
            }
        });

        it("should sweep at most once per interval", () => {
            const dir = _tempDir("prune-throttle");
            try {
                const now = Date.now();
                const stale = hashText("stale one");
                writeEmitCache(dir, stale, "// stale");
                _age(dir, stale, 8 * DAY, now);

                assert.equal(pruneEmitCache(dir, now - 2 * DAY, 7 * DAY, DAY), 0, "first sweep: nothing old enough yet");
                assert.equal(pruneEmitCache(dir, now - 2 * DAY + 1000, 7 * DAY, DAY), -1, "a second sweep within the interval is skipped");
                assert.equal(pruneEmitCache(dir, now, 7 * DAY, DAY), 1, "after the interval it sweeps again");
            } finally {
                _rm(dir);
            }
        });

        it("should remove program manifests and build info no run has used within the age limit", () => {
            // A run-scoped check keeps one of each for every set of files it was rooted at, so
            // every glob no longer run leaves them behind
            const dir = _tempDir("prune-program");
            try {
                const now = Date.now();
                const file = path.join(dir, "a.ts");
                fs.writeFileSync(file, "export const a = 1;", "utf8");
                const projectPath = path.join(dir, "tsconfig.json");
                const manifest = createProgramManifest("fp", [ file ], [ file ], [], true);
                writeProgramManifest(dir, projectPath, manifest, [ file ]);
                writeProgramManifest(dir, projectPath, manifest, [ file, projectPath ]);
                const infoPath = buildInfoPath(dir, projectPath, "fp");
                fs.mkdirSync(path.dirname(infoPath), { recursive: true });
                fs.writeFileSync(infoPath, "{}", "utf8");

                const old = new Date(now - 30 * DAY);
                arrForEach(fs.readdirSync(path.join(dir, "program")), (name) => {
                    fs.utimesSync(path.join(dir, "program", name), old, old);
                });
                fs.utimesSync(infoPath, old, old);

                assert.isNotNull(readProgramManifest(dir, projectPath, "fp", [ file ]), "one is read, which marks it used");
                assert.equal(pruneEmitCache(dir, now, 7 * DAY, 0), 2, "the other manifest and the build info");
                assert.isNotNull(readProgramManifest(dir, projectPath, "fp", [ file ]), "the one read is kept");
                assert.isNull(readProgramManifest(dir, projectPath, "fp", [ file, projectPath ]));
                assert.isFalse(fs.existsSync(infoPath));
            } finally {
                _rm(dir);
            }
        });

        it("should do nothing without a cache directory or an emit directory", () => {
            const dir = _tempDir("prune-empty");
            try {
                assert.equal(pruneEmitCache(null, Date.now(), 7 * DAY, 0), 0);
                assert.equal(pruneEmitCache(dir, Date.now(), 7 * DAY, 0), 0);
            } finally {
                _rm(dir);
            }
        });
    });

    describe("getCacheDir", () => {
        it("should use node_modules/.cache/tripwire when node_modules exists", () => {
            const dir = _tempDir("withnm");
            try {
                fs.mkdirSync(path.join(dir, "node_modules"), { recursive: true });
                resetCacheDirs();

                const cacheDir = getCacheDir(dir);

                assert.equal(cacheDir, path.join(dir, "node_modules", ".cache", "tripwire"));
                assert.isTrue(fs.existsSync(cacheDir), "the directory should have been created");
            } finally {
                resetCacheDirs();
                _rm(dir);
            }
        });

        it("should fall back outside the project when there is no node_modules", function () {
            const dir = _tempDir("nonm");
            try {
                resetCacheDirs();

                const cacheDir = getCacheDir(dir);
                if (cacheDir === null && tempIsTheMachines()) {
                    // A Windows service's temp folder is the machine's, where no cache is kept (the
                    // test below): there is no fallback to check here
                    this.skip();
                }

                assert.isString(cacheDir);
                assert.isTrue(cacheDir.indexOf(path.resolve(dir)) !== 0,
                    "nothing may be written into the project tree, where it could be committed or published");
            } finally {
                resetCacheDirs();
                _rm(dir);
            }
        });

        it("should give different projects different fallback directories", () => {
            const a = _tempDir("proj-a");
            const b = _tempDir("proj-b");
            try {
                resetCacheDirs();
                assert.notEqual(getCacheDir(a), getCacheDir(b));
            } finally {
                resetCacheDirs();
                _rm(a);
                _rm(b);
            }
        });

        it("should use no temp folder cache for a Windows service, whose temp folder is the machine's", function () {
            if (process.platform !== "win32") {
                // Only Windows gives a service the machine's own temp folder
                this.skip();
            }

            const dir = _tempDir("service");
            const temp = { TEMP: process.env.TEMP, TMP: process.env.TMP };
            const systemRoot = process.env.SystemRoot || process.env.windir || "C:\\Windows";
            // A temp folder of the test's own, as a user has: never the run's own, which may itself be
            // the machine's when this suite runs as a service
            const ownTemp = _tempDir("own-temp");
            // An environment variable set to undefined becomes the string "undefined": an unset one is deleted
            const setTemp = (value: string | undefined) => {
                [ "TEMP", "TMP" ].forEach((name) => {
                    if (value === undefined) {
                        delete process.env[name];
                    } else {
                        process.env[name] = value;
                    }
                });
            };
            try {
                [ path.join(systemRoot, "Temp"), path.join(systemRoot, "SystemTemp"), path.join(systemRoot, ".tmp"), systemRoot ].forEach((shared) => {
                    setTemp(shared);
                    resetCacheDirs();
                    assert.isNull(getCacheDir(dir), "under " + shared + ", any user could have made the folder first");
                });

                setTemp(ownTemp);
                resetCacheDirs();
                assert.isString(getCacheDir(dir), "while a user's own temp folder is used as ever");
            } finally {
                process.env.TEMP = temp.TEMP;
                process.env.TMP = temp.TMP;
                if (temp.TEMP === undefined) {
                    delete process.env.TEMP;
                }
                if (temp.TMP === undefined) {
                    delete process.env.TMP;
                }
                resetCacheDirs();
                _rm(dir);
                _rm(ownTemp);
            }
        });

        // Where users share the temp folder (posix): another user could make the directory first,
        // under a name anyone can work out, and so write the JavaScript a later run executes
        it("should make the fallback directory this user's alone, and use none that others may write to", function () {
            if (typeof process.getuid !== "function") {
                // Windows: the temp folder is the user's own, with no owner or mode to check
                this.skip();
            }

            const dir = _tempDir("shared-tmp");
            let cacheDir: string | null = null;
            try {
                resetCacheDirs();
                cacheDir = getCacheDir(dir);

                assert.isString(cacheDir);
                assert.includes(path.basename(cacheDir), "-" + process.getuid() + "-", "named for the user");
                assert.equal(fs.statSync(cacheDir).mode & 0o077, 0, "made for the user alone");

                fs.chmodSync(cacheDir, 0o777);
                resetCacheDirs();
                assert.isNull(getCacheDir(dir), "one that others may write to is not used: no cache, rather than theirs");
            } finally {
                resetCacheDirs();
                _rm(dir);
                if (cacheDir) {
                    _rm(cacheDir);
                }
            }
        });
    });

    describe("buildInfoPath", () => {
        it("should be inside the cache directory, never beside the tsconfig", () => {
            const dir = _tempDir("buildinfo");
            try {
                const projectPath = path.join(dir, "tsconfig.json");
                const cacheDir = path.join(dir, "node_modules", ".cache", "tripwire");
                const infoPath = buildInfoPath(cacheDir, projectPath, "fp");

                assert.isString(infoPath);
                assert.isTrue(infoPath.indexOf(cacheDir) === 0, "the build info belongs in the cache directory");
                assert.notEqual(path.dirname(infoPath), path.dirname(projectPath),
                    "a .tsbuildinfo next to the tsconfig gets matched by include globs and published");
                assert.isTrue(/\.tsbuildinfo$/.test(infoPath));
            } finally {
                _rm(dir);
            }
        });

        it("should differ per project and per fingerprint", () => {
            const cacheDir = path.join(os.tmpdir(), "tripwire-cache-test");

            assert.notEqual(buildInfoPath(cacheDir, "/a/tsconfig.json", "fp"), buildInfoPath(cacheDir, "/b/tsconfig.json", "fp"));
            assert.notEqual(buildInfoPath(cacheDir, "/a/tsconfig.json", "fp1"), buildInfoPath(cacheDir, "/a/tsconfig.json", "fp2"));
        });

        it("should be null when there is no cache directory", () => {
            assert.isNull(buildInfoPath(null, "/a/tsconfig.json", "fp"));
        });
    });

    describe("hashFile", () => {
        it("should digest a file's content", () => {
            const dir = _tempDir("hashfile");
            try {
                const target = path.join(dir, "a.ts");
                fs.writeFileSync(target, "export const a = 1;", "utf8");

                assert.equal(hashFile(target), hashText("export const a = 1;"));
            } finally {
                _rm(dir);
            }
        });

        it("should return null for a file it cannot read", () => {
            assert.isNull(hashFile(path.join(os.tmpdir(), "tripwire-missing-" + Math.random() + ".ts")));
        });
    });

    describe("the program manifest", () => {
        let dir: string;
        let a: string;
        let b: string;
        let roots: string[];

        function _manifest(checked?: boolean) {
            return createProgramManifest("fp", roots, [ a, b ], lockSignatures(dir), !!checked);
        }

        beforeEach(() => {
            dir = _tempDir("manifest");
            a = path.join(dir, "a.ts");
            b = path.join(dir, "b.ts");
            fs.writeFileSync(a, "export const a = 1;", "utf8");
            fs.writeFileSync(b, "export const b = 2;", "utf8");
            roots = [ a ];
        });

        afterEach(() => {
            _rm(dir);
        });

        it("should validate against unchanged inputs", () => {
            assert.isTrue(checkProgramManifest(_manifest(), "fp", roots, lockSignatures(dir)).current);
        });

        it("should record every file it was given, not just the roots", () => {
            const manifest = _manifest();

            assert.equal(manifest.files.length, 2, "a dependency's contents change what a file compiles to");
        });

        it("should be invalidated by an edit to any recorded file", () => {
            const manifest = _manifest();
            fs.writeFileSync(b, "export const b = 3;", "utf8");

            assert.isFalse(checkProgramManifest(manifest, "fp", roots, lockSignatures(dir)).current,
                "b is not a root, but the program still used it");
        });

        it("should be invalidated by a deleted file", () => {
            const manifest = _manifest();
            fs.unlinkSync(b);

            assert.isFalse(checkProgramManifest(manifest, "fp", roots, lockSignatures(dir)).current);
        });

        it("should be invalidated by a different compiler or options", () => {
            assert.isFalse(checkProgramManifest(_manifest(), "other-fp", roots, lockSignatures(dir)).current);
        });

        it("should be invalidated when the roots change", () => {
            const manifest = _manifest();

            assert.isFalse(checkProgramManifest(manifest, "fp", [ a, b ], lockSignatures(dir)).current, "a file was added");
            assert.isFalse(checkProgramManifest(manifest, "fp", [], lockSignatures(dir)).current, "all files removed");
            assert.isFalse(checkProgramManifest(manifest, "fp", [ b ], lockSignatures(dir)).current, "a different file");
        });

        it("should be invalidated when an install changes how imports resolve", () => {
            const manifest = _manifest();
            const locks = lockSignatures(dir).concat([ [ "package-lock.json", "123:456" ] ]);

            assert.isFalse(checkProgramManifest(manifest, "fp", roots, locks).current);
        });

        it("should name the lock file whose install changed", () => {
            const recorded = createProgramManifest("fp", roots, roots, [ [ "package-lock.json", "1:1" ] ], true);

            const check = checkProgramManifest(recorded, "fp", roots, [ [ "package-lock.json", "2:2" ] ]);

            assert.isFalse(check.current);
            assert.equal(check.reason, "an install changed how imports resolve (package-lock.json)");
        });

        it("should reject a null or unrecognised manifest", () => {
            assert.isFalse(checkProgramManifest(null, "fp", roots, []).current);
            assert.isFalse(checkProgramManifest({ v: 99 } as any, "fp", roots, []).current);
        });

        it("should reject a manifest that recorded no files", () => {
            const manifest = createProgramManifest("fp", roots, [], [], true);

            assert.isFalse(checkProgramManifest(manifest, "fp", roots, []).current,
                "an empty record describes nothing and must never validate");
        });

        it("should give different inputs different signatures", () => {
            const first = _manifest().signature;
            fs.writeFileSync(b, "export const b = 3;", "utf8");

            assert.notEqual(first, _manifest().signature,
                "the signature keys the cached output, so it has to turn over when any input does");
        });

        it("should say why it was invalidated", () => {
            // The reason is printed by the CLI, so "the cache did not help" can be told apart from
            // "the cache is not working".
            const manifest = _manifest();

            assert.equal(checkProgramManifest(manifest, "fp", roots, lockSignatures(dir)).reason, "",
                "no reason when nothing changed");

            assert.isTrue(checkProgramManifest(null, "fp", roots, []).reason.indexOf("nothing cached") !== -1);
            assert.isTrue(checkProgramManifest(manifest, "other-fp", roots, lockSignatures(dir)).reason.indexOf("compiler") !== -1);
            assert.isTrue(checkProgramManifest(manifest, "fp", [ a, b ], lockSignatures(dir)).reason.indexOf("different set of files") !== -1);

            const locks = lockSignatures(dir).concat([ [ "package-lock.json", "1:2" ] ]);
            assert.isTrue(checkProgramManifest(manifest, "fp", roots, locks).reason.indexOf("install") !== -1);
        });

        it("should name the file that changed", () => {
            const manifest = _manifest();
            fs.writeFileSync(b, "export const b = 99;", "utf8");

            const result = checkProgramManifest(manifest, "fp", roots, lockSignatures(dir));

            assert.isFalse(result.current);
            assert.isTrue(result.reason.indexOf("b.ts") !== -1, "the reason should name the file: " + result.reason);
            assert.isTrue(result.reason.indexOf("changed") !== -1);
        });

        it("should round-trip through the cache directory", () => {
            const manifest = _manifest(true);
            const projectPath = path.join(dir, "tsconfig.json");

            assert.isNull(readProgramManifest(dir, projectPath, "fp"), "nothing stored yet");

            writeProgramManifest(dir, projectPath, manifest);
            const loaded = readProgramManifest(dir, projectPath, "fp");

            assert.isDefined(loaded);
            assert.equal(loaded.signature, manifest.signature);
            assert.isTrue(loaded.checked);
            assert.isTrue(checkProgramManifest(loaded, "fp", roots, lockSignatures(dir)).current);
        });

        it("should keep manifests for different projects and fingerprints apart", () => {
            const manifest = _manifest();

            writeProgramManifest(dir, path.join(dir, "tsconfig.json"), manifest);

            assert.isNull(readProgramManifest(dir, path.join(dir, "other.json"), "fp"), "a different project");
            assert.isNull(readProgramManifest(dir, path.join(dir, "tsconfig.json"), "other-fp"), "different options");
        });

        it("should record whether the run type-checked cleanly", () => {
            assert.isFalse(_manifest(false).checked, "a transpile-only run proves nothing about types");
            assert.isTrue(_manifest(true).checked);
        });

        it("should treat a corrupt manifest as absent", () => {
            const projectPath = path.join(dir, "tsconfig.json");
            writeProgramManifest(dir, projectPath, _manifest());

            const stored = path.join(dir, "program", fs.readdirSync(path.join(dir, "program"))[0]);
            fs.writeFileSync(stored, "{not json", "utf8");

            assert.isNull(readProgramManifest(dir, projectPath, "fp"));
        });

        it("should ignore a write with no cache directory", () => {
            writeProgramManifest(null, path.join(dir, "tsconfig.json"), _manifest());
            assert.isNull(readProgramManifest(null, path.join(dir, "tsconfig.json"), "fp"));
        });

        it("should keep a manifest for each set of roots a run-scoped check was rooted at", () => {
            // Shared, each glob of `--type-check-scope run` replaced the other's, so a run alternating
            // between two was always "rebuilt"
            const projectPath = path.join(dir, "tsconfig.json");
            const first = createProgramManifest("fp", [ a ], [ a ], [], true);
            const second = createProgramManifest("fp", [ b ], [ b ], [], true);

            writeProgramManifest(dir, projectPath, first, [ a ]);
            writeProgramManifest(dir, projectPath, second, [ b ]);

            assert.equal(readProgramManifest(dir, projectPath, "fp", [ a ]).signature, first.signature);
            assert.equal(readProgramManifest(dir, projectPath, "fp", [ b ]).signature, second.signature);
            assert.isNull(readProgramManifest(dir, projectPath, "fp"), "the project's own check keeps one of its own");
        });

        it("should treat a manifest of another shape as absent, rather than throw", () => {
            // Hand-edited, or written by another version: a malformed entry threw out of the compile hook
            const projectPath = path.join(dir, "tsconfig.json");
            const good = _manifest();
            const variants: any[] = [
                objAssign({}, good, { locks: [ null ] }),
                objAssign({}, good, { locks: [ [ "package.json" ] ] }),
                objAssign({}, good, { files: [ [ a, 1 ] ] }),
                objAssign({}, good, { files: "a.ts" }),
                objAssign({}, good, { roots: [ 1 ] }),
                objAssign({}, good, { fingerprint: null })
            ];

            writeProgramManifest(dir, projectPath, good);
            assert.isNotNull(readProgramManifest(dir, projectPath, "fp"), "the manifest as it was written");
            const stored = path.join(dir, "program", fs.readdirSync(path.join(dir, "program"))[0]);

            arrForEach(variants, (variant) => {
                const described = JSON.stringify(variant);
                assert.isFalse(checkProgramManifest(variant, "fp", roots, lockSignatures(dir)).current, described);

                fs.writeFileSync(stored, described, "utf8");
                assert.isNull(readProgramManifest(dir, projectPath, "fp"), described);
            });
        });

        it("should treat roots that differ only in a drive letter's case as the same", () => {
            const lower = createProgramManifest("fp", [ "d:\\p\\a.ts" ], [ a ], [], true);
            const upper = createProgramManifest("fp", [ "D:\\p\\a.ts" ], [ a ], [], true);

            assert.equal(lower.signature, upper.signature, "the cached output is keyed by the signature");
            assert.isTrue(checkProgramManifest(lower, "fp", [ "D:/p/a.ts" ], []).current);
        });

        it("should keep one cache for a project whichever case its drive letter is given in", function (this: ITestContext) {
            if (process.platform !== "win32" || !/^[a-z]:/i.test(dir)) {
                this.skip();
            }

            const flip = (value: string) => (value.charAt(0) === value.charAt(0).toLowerCase() ? value.charAt(0).toUpperCase() : value.charAt(0).toLowerCase()) + value.substring(1);
            const projectPath = path.join(dir, "tsconfig.json");
            writeProgramManifest(dir, projectPath, _manifest(), [ a ]);

            assert.isNotNull(readProgramManifest(dir, flip(projectPath), "fp", [ flip(a) ]), "the manifest");
            assert.equal(buildInfoPath(dir, flip(projectPath), "fp"), buildInfoPath(dir, projectPath, "fp"), "the build info");
            assert.equal(rootsKey([ flip(a), b ]), rootsKey([ a, b ]), "the roots a check's build info is kept for");
        });

        describe("a dependency's files", () => {
            let dep: string;

            beforeEach(() => {
                dep = path.join(dir, "node_modules", "dep", "index.d.ts");
                fs.mkdirSync(path.dirname(dep), { recursive: true });
                fs.writeFileSync(dep, "export declare const dep: number;", "utf8");
            });

            it("should record the size and times of a file in node_modules, and of no other", () => {
                const manifest = createProgramManifest("fp", roots, [ a, dep ], [], true);

                assert.equal(manifest.files[0].length, 2, "the project's own file is always read: " + JSON.stringify(manifest.files[0]));
                assert.equal(manifest.files[1].length, 3, "the dependency's: " + JSON.stringify(manifest.files[1]));
            });

            it("should take a dependency's file as unchanged, without reading it, while its size and times are as recorded", () => {
                const manifest = createProgramManifest("fp", roots, [ a, dep ], [], true);
                // A digest it would not match, were the file read
                manifest.files[1][1] = hashText("something else");

                assert.isTrue(checkProgramManifest(manifest, "fp", roots, []).current);
            });

            it("should read a dependency's file again once its times change, and not count a touch as a change", () => {
                const manifest = createProgramManifest("fp", roots, [ a, dep ], [], true);
                const later = new Date(Date.now() + 60000);
                fs.utimesSync(dep, later, later);

                assert.isTrue(checkProgramManifest(manifest, "fp", roots, []).current, "the same content");

                manifest.files[1][1] = hashText("something else");
                const result = checkProgramManifest(manifest, "fp", roots, []);
                assert.isFalse(result.current, "read, and found to differ");
                assert.isTrue(result.reason.indexOf("index.d.ts") !== -1, result.reason);
            });

            it("should see a dependency's file rewritten with the same size and modified time", async () => {
                // An install may give a package's files the times its archive recorded: the change
                // time is the one it cannot keep. A whole second, so that the time set back is exact
                const archived = new Date(Math.floor(Date.now() / 1000) * 1000 - 60000);
                fs.utimesSync(dep, archived, archived);
                const manifest = createProgramManifest("fp", roots, [ a, dep ], [], true);
                const before = fs.statSync(dep);

                // An install comes long after the run that recorded the file's times, never within
                // the same tick of the filesystem's clock, as this rewrite could on Linux
                await _pastChangeTime(dir, before.ctimeMs);
                fs.writeFileSync(dep, "export declare const dap: number;", "utf8");
                fs.utimesSync(dep, archived, archived);
                const after = fs.statSync(dep);

                assert.equal(after.size, before.size);
                assert.equal(after.mtimeMs, before.mtimeMs);
                assert.notEqual(after.ctimeMs, before.ctimeMs, "only the change time differs");
                assert.isFalse(checkProgramManifest(manifest, "fp", roots, []).current);
            });

            it("should name a dependency's file that is gone, as an uninstall leaves it", () => {
                const manifest = createProgramManifest("fp", roots, [ a, dep ], [], true);
                fs.rmSync(dep);

                const result = checkProgramManifest(manifest, "fp", roots, []);
                assert.isFalse(result.current);
                assert.isTrue(result.reason.indexOf("index.d.ts") !== -1, result.reason);
            });

            it("should leave out a dependency's file it cannot read", () => {
                const gone = path.join(path.dirname(dep), "gone.d.ts");
                const manifest = createProgramManifest("fp", roots, [ a, dep, gone ], [], true);

                assert.deepEqual(manifest.files.map((entry) => entry[0]), [ a, dep ], "only the files it could read");
            });
        });
    });

    describe("lockSignatures", () => {
        it("should sign the resolution-determining files that exist", () => {
            const dir = _tempDir("locks");
            try {
                assert.deepEqual(lockSignatures(dir), [], "nothing to sign in an empty directory");

                fs.writeFileSync(path.join(dir, "package.json"), "{}", "utf8");
                const signed = lockSignatures(dir);

                assert.equal(signed.length, 1);
                assert.equal(signed[0][0], "package.json");
                assert.isString(signed[0][1]);
            } finally {
                _rm(dir);
            }
        });

        it("should change when a lock file changes", (done) => {
            const dir = _tempDir("lockchange");
            const lock = path.join(dir, "package-lock.json");
            fs.writeFileSync(lock, "{}", "utf8");
            const before = lockSignatures(dir);

            // Size is part of the signature, so a differently sized file is enough -- no need to
            // depend on the filesystem's modified-time resolution.
            setTimeout(() => {
                try {
                    fs.writeFileSync(lock, "{ \"lockfileVersion\": 3 }", "utf8");
                    assert.notEqual(JSON.stringify(lockSignatures(dir)), JSON.stringify(before));
                    done();
                } catch (e) {
                    done(e as any);
                } finally {
                    _rm(dir);
                }
            }, 10);
        });
    });
});
