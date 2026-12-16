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

// docs/scripts/genTourImages.js makes the images in docs/tour.md from real runs. It is plain node
// JavaScript outside any project, so it is reached with require().
// eslint-disable-next-line @typescript-eslint/no-var-requires
const gen = require("../../../../../docs/scripts/genTourImages");

const ESC = "\x1b[";

/**
 * Covers the tour's image generator without running it: how a capture is cleaned of the machine it
 * ran on before it is drawn, how the commands are shown, that a run which fails or hangs is refused
 * (against small scripts standing in for the CLI), and that the committed images are the ones the
 * page shows.
 */
describe("docs genTourImages", () => {
    describe("displayCommand", () => {
        it("quotes the arguments a shell would expand, and nothing else", () => {
            assert.equal(gen.displayCommand("npx tripwire", [ "--target", "browser", "test/src/!(node|worker)/**/*.test.ts" ]),
                "npx tripwire --target browser \"test/src/!(node|worker)/**/*.test.ts\"");
            assert.equal(gen.displayCommand("npx tripwire", [ "test/a.test.ts" ]), "npx tripwire test/a.test.ts");
        });
    });

    describe("cleanOutput", () => {
        const cwd = "C:\\work\\repo\\core";

        it("drops the lines that only say how the run was set up", () => {
            const raw = [
                "Matched 3 file(s)",
                "Launching browser target via Puppeteer...",
                "  Module graph: 113 modules processed, 113 unique in graph (3426ms)",
                "Ready to run tests after 6217ms (prep: 2791ms, compile: 3426ms)",
                "Server URL: http://127.0.0.1:55316/",
                "Compile cache: reused -- nothing changed",
                "Type-checking TypeScript project: " + cwd + "\\test\\tsconfig.test.json",
                "Type-check completed in 231ms",
                "",
                "  Running tests...",
                "",
                "  " + ESC + "32m17 passing" + ESC + "39m  (44ms)",
                "Run summary: total=17 passed=17",
                "Total elapsed: 8864ms (prep: 2791ms, compile: 3426ms, tests: 44ms)"
            ].join("\n");

            assert.deepEqual(gen.cleanOutput(raw, cwd), [
                "Launching browser target via Puppeteer...",
                "",
                "  " + ESC + "32m17 passing" + ESC + "39m  (44ms)"
            ], "the run's total time too: this machine's, where the tour quotes measured ones");
        });

        it("shows the working directory as \".\", in either slash direction, with forward slashes", () => {
            assert.deepEqual(gen.cleanOutput("Wrote coverage: " + cwd + "\\coverage\\browser\\coverage-final.json", cwd),
                [ "Wrote coverage: ./coverage/browser/coverage-final.json" ]);
            assert.deepEqual(gen.cleanOutput("see C:/work/repo/core/coverage", cwd), [ "see ./coverage" ]);
        });

        it("keeps at most one blank line in a row, and none at either end", () => {
            assert.deepEqual(gen.cleanOutput("\n\na\n\n\n\nb\n\n", cwd), [ "a", "", "b" ]);
        });
    });

    describe("transcript", () => {
        it("puts each step's command after a prompt, its output after that, and a blank line between steps", () => {
            const lines = gen.transcript([
                { display: "npx tripwire a", output: "one\n", cwd: "/x" },
                { display: "npx tripwire b", output: "Matched 1 file(s)\ntwo", cwd: "/x" }
            ]);

            assert.deepEqual(lines, [ gen.PROMPT + "npx tripwire a", "one", "", gen.PROMPT + "npx tripwire b", "two" ]);
        });
    });

    describe("runCore", function () {
        this.timeout(30000);
        let dir: string;

        // A stand-in for the CLI: a script of its own in a folder of its own
        function script(name: string, code: string): string {
            const file = path.join(dir, name);
            fs.writeFileSync(file, code, "utf8");
            return file;
        }

        function isAlive(pid: number): boolean {
            try {
                process.kill(pid, 0);
            } catch (e) {
                return false;
            }

            // A signal reaches a zombie too: one ended that nothing has reaped yet (a container whose
            // first process is node, which reaps only its own children) is as gone as the run needs
            try {
                // eslint-disable-next-line security/detect-non-literal-fs-filename
                const stat = fs.readFileSync("/proc/" + pid + "/stat", "utf8");
                const state = / ([A-Z]) /.exec(stat.substring(stat.lastIndexOf(")") + 1));
                if (state && state[1] === "Z") {
                    return false;
                }
            } catch (e) {
                // No /proc (macOS, Windows): the signal's answer stands
            }

            return true;
        }

        async function gone(pid: number): Promise<boolean> {
            for (let lp = 0; lp < 50 && isAlive(pid); lp++) {
                await new Promise((resolve) => setTimeout(resolve, 100));
            }

            return !isAlive(pid);
        }

        beforeEach(() => {
            dir = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-tour-test-"));
        });

        afterEach(() => {
            // What a hung run started, which runCore failed to end, is ended here rather than left
            // running on this machine for good
            const pids = path.join(dir, "pids.json");
            try {
                if (fs.existsSync(pids)) {
                    JSON.parse(fs.readFileSync(pids, "utf8")).forEach((pid: number) => {
                        try {
                            process.kill(pid, "SIGKILL");
                        } catch (e) {
                            // Already ended
                        }
                    });
                }
            } catch (e) {
                // A run ended part way through writing it: nothing to read, and the folder still goes
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });

        it("resolves with what the run printed, both streams in the order it wrote them", async () => {
            const cli = script("passes.js", "process.stdout.write('one\\n'); process.stderr.write('two\\n'); process.stdout.write('three\\n');");

            const output = await gen.runCore([], false, { cli: cli, cwd: dir });

            assert.equal(output.replace(/\r\n/g, "\n"), "one\ntwo\nthree\n");
        });

        it("refuses a run that fails, saying why with the end of what it printed, so it never becomes an image", async () => {
            const cli = script("fails.js", "console.log('2 failing'); process.exit(3);");

            let failure: any = null;
            await gen.runCore([ "--reporter", "min" ], false, { cli: cli, cwd: dir }).catch((e: any) => {
                failure = e;
            });

            assert.isNotNull(failure, "refused");
            assert.includes(failure.message, "tripwire --reporter min failed (exit code 3)");
            assert.includes(failure.message, "2 failing");
        });

        it("ends a run that hangs, with everything it started, and refuses it", async () => {
            const pids = path.join(dir, "pids.json");
            const cli = script("hangs.js", [
                "const child = require('child_process').spawn(process.execPath, [ '-e', 'setInterval(() => 0, 1000)' ], { stdio: 'ignore' });",
                "require('fs').writeFileSync(" + JSON.stringify(pids) + ", JSON.stringify([ process.pid, child.pid ]));",
                "console.log('waiting');",
                "setInterval(() => 0, 1000);"
            ].join("\n"));

            // Room for two node start-ups on a machine short of memory before the run is given up on
            let failure: any = null;
            await gen.runCore([], false, { cli: cli, cwd: dir, timeoutMs: 10000, graceMs: 200 }).catch((e: any) => {
                failure = e;
            });

            assert.isNotNull(failure, "refused");
            assert.includes(failure.message, "timed out after 10s");
            assert.isTrue(fs.existsSync(pids), "the run started what it does within the time it had: " + failure.message);
            assert.includes(failure.message, "waiting");
            const started: number[] = JSON.parse(fs.readFileSync(pids, "utf8"));
            assert.isTrue(await gone(started[0]), "the run is ended");
            assert.isTrue(await gone(started[1]), "and so is what it started");
        });
    });

    describe("the committed images", () => {
        const repo = gen.REPO;
        let tour: string;
        let images: string[];

        before(() => {
            tour = fs.readFileSync(path.join(repo, "docs", "tour.md"), "utf8");
            images = fs.readdirSync(gen.OUT_DIR);
        });

        it("are each shown by docs/tour.md, and every image it shows exists", () => {
            assert.isAbove(images.length, 0, "there are images to check");
            images.forEach((name: string) => {
                assert.isTrue(tour.indexOf("images/tour/" + name) !== -1, name + " is shown");
            });

            const shown = (tour.match(/images\/tour\/[\w.-]+/g) || []).map((link: string) => link.substring("images/tour/".length));
            assert.isAbove(shown.length, 0, "the tour shows images");
            shown.forEach((name: string) => {
                assert.isTrue(images.indexOf(name) !== -1, name + " exists");
            });
        });

        it("carry nothing of the machine they were made on -- whichever machine that was", () => {
            const svgs = images.filter((name: string) => /\.svg$/.test(name));
            assert.isAbove(svgs.length, 0, "there are terminal images to check");
            svgs.forEach((name: string) => {
                const svg = fs.readFileSync(path.join(gen.OUT_DIR, name), "utf8");
                assert.equal(svg.indexOf(repo), -1, name + " has no absolute path");
                assert.equal(svg.indexOf(repo.replace(/\\/g, "/")), -1, name + " has no absolute path");
                // Not only this checkout's: a drive letter, or a home or temp directory, from any machine
                assert.isFalse(/\b[A-Za-z]:[\\/]|\/(home|Users|tmp|var\/folders)\/|\\Users\\/.test(svg), name + " has no absolute path from anywhere");
                assert.isFalse(/Server URL|127\.0\.0\.1|localhost:\d/.test(svg), name + " has no server address");
            });
        });
    });
});
