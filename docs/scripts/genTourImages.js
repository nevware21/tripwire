/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

/*
 * Regenerates the images used by docs/tour.md.
 *
 *     node docs/scripts/genTourImages.js
 *
 * Every image is a real run, nothing is mocked up:
 *
 *  - the terminal images run the built CLI over tripwire's own core test suite -- one test file on
 *    each target, the whole suite on each target as core's own npm scripts run it, and coverage on
 *    the browser and node targets as core's npm scripts make it -- with FORCE_COLOR=1, and render
 *    the captured ANSI to SVG with genReporterImages.js's renderer;
 *  - the browser images drive the interactive page with puppeteer, over the small project the
 *    runner's own interactive-page tests use (internal/runner/test/fixtures/interactive).
 *
 * Pass `terminal` or `browser` to make just that set: `node docs/scripts/genTourImages.js browser`.
 *
 * The terminal captures are cleaned before they are drawn: lines that only report how the run was
 * set up (server ports, absolute paths, module counts) are dropped or made relative, so the images
 * carry nothing of the machine they were made on. Timings are left as measured. A run that fails,
 * is killed or times out stops the script rather than becoming an image. The browser images show
 * the page as it is, loopback address and port included.
 *
 * Needs the runner built (core/bin/tripwire.js) and puppeteer's Chrome installed (see
 * internal/runner's install script). It overwrites core/coverage and core/.nyc_output, which are
 * generated output, and leaves the fixture with no Appearance choices.
 */

"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const { createRequire } = require("module");
const { pathToFileURL } = require("url");
const { toSvg } = require("./genReporterImages");

const REPO = path.resolve(__dirname, "..", "..");
const CORE = path.join(REPO, "core");
const CLI = path.join(CORE, "bin", "tripwire.js");
const OUT_DIR = path.join(REPO, "docs", "images", "tour");
const FIXTURE = path.join(REPO, "internal", "runner", "test", "fixtures", "interactive");
const RUNNER = path.join(REPO, "internal", "runner");

// One of core's own test files: small enough to read, and run as-is on every target
const DEMO_FILE = "test/src/assert/assert.isString.test.ts";
const PROJECT = [ "-p", "test/tsconfig.test.json" ];

// The globs core's own test:node, test:browser and test:worker scripts run: everything but the two
// folders that hold the other targets' own tests
const SUITE_GLOBS = {
    node: "test/src/!(browser|worker)/**/*.test.ts",
    browser: "test/src/!(node|worker)/**/*.test.ts",
    worker: "test/src/!(node|browser)/**/*.test.ts"
};

const PROMPT = "\x1b[90m$\x1b[39m ";

// The window the wide browser images start from; each is then made as tall as the page (fitWindow)
const WIDE = { width: 1200, height: 720 };

// Lines that say nothing about the run itself: how it was set up on this machine, and how long that
// took here -- the tour's measured times are its table, from the benchmark
const DROP = [
    /^Total elapsed:/,
    /^Matched \d+ file/,
    /^\s*Running tests\.\.\.\s*$/,
    /^Run summary:/,
    /^Server URL:/,
    /^\s*Module graph:/,
    /^Ready to run tests after/,
    /^Compile cache:/,
    /^Type-check(ing TypeScript project:| completed in)/,
    /^Coverage (written|report)/
];

/** `args` as they would be typed, quoting the ones a shell would expand. */
function displayCommand(command, args) {
    return [ command ].concat(args.map((arg) => (/[*!(|)]/.test(arg) ? "\"" + arg + "\"" : arg))).join(" ");
}

/**
 * The captured output, ready to draw: the set-up chatter in DROP gone, `cwd` (in either slash
 * direction) shown as ".", and blank lines trimmed at the ends and never more than one in a row.
 */
function cleanOutput(raw, cwd) {
    const roots = [ cwd, cwd.replace(/\\/g, "/") ];
    const lines = [];

    String(raw).split(/\r?\n/).forEach((line) => {
        const plain = line.replace(/\x1b\[[0-9;]*m/g, "");
        if (DROP.some((re) => re.test(plain))) {
            return;
        }

        let shown = line;
        roots.forEach((root) => {
            shown = shown.split(root).join(".");
        });

        // A path made relative reads the same on every platform
        shown = shown.replace(/\.\\[^\s]*/g, (found) => found.replace(/\\/g, "/"));

        if (!shown.trim() && (!lines.length || !lines[lines.length - 1].trim())) {
            return;
        }

        lines.push(shown.replace(/\s+$/, ""));
    });

    while (lines.length && !lines[lines.length - 1].trim()) {
        lines.pop();
    }

    return lines;
}

/** Each step's command after a prompt, then its cleaned output, with a blank line between steps. */
function transcript(steps) {
    const lines = [];
    steps.forEach((step, idx) => {
        if (idx) {
            lines.push("");
        }

        lines.push(PROMPT + step.display);
        Array.prototype.push.apply(lines, cleanOutput(step.output, step.cwd));
    });

    return lines;
}

// The longest any one run may take before it counts as hung
const RUN_TIMEOUT_MS = 10 * 60 * 1000;

// How long a hung run on posix is given to close the browser it started before it is killed
const KILL_GRACE_MS = 5000;

// An empty home folder for every run, so that no config file of the user's -- a .tripwirerc in the
// home folder, with its own reporter, grep, bail or style -- changes the images. Made on first use,
// and removed as this process ends.
let homeDir = null;

/** The environment a run gets: this one's, with an empty home folder (see homeDir). */
function runEnv(extra) {
    if (!homeDir) {
        homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-tour-home-"));
        process.once("exit", () => fs.rmSync(homeDir, { recursive: true, force: true }));
    }

    return Object.assign({}, process.env, {
        HOME: homeDir,
        USERPROFILE: homeDir,
        // Puppeteer's Chrome stays where it is: its cache is in the real home folder unless set elsewhere
        PUPPETEER_CACHE_DIR: process.env.PUPPETEER_CACHE_DIR || path.join(os.homedir(), ".cache", "puppeteer")
    }, extra || {});
}

// The runs going now, ended with this process should it be stopped (see main) -- and whether it has
// been, after which no run starts
const running = new Set();
let stopping = false;

/** SIGKILLs `child`'s process group, or, for a child with no group of its own, the child. */
function _killGroup(child) {
    try {
        process.kill(-child.pid, "SIGKILL");
    } catch (e) {
        try {
            process.kill(child.pid, "SIGKILL");
        } catch (e2) {
            // Already gone
        }
    }
}

/**
 * Ends `child` and everything it started -- a hung browser-target run's Chrome as well as the CLI,
 * which on a machine short of memory must not be left behind. On Windows taskkill ends the whole
 * tree; on posix the CLI is asked to stop first, so puppeteer closes the Chrome it launched in a
 * process group of its own, then its group is killed.
 */
function killTree(child, graceMs) {
    try {
        if (process.platform === "win32") {
            spawnSync("taskkill", [ "/pid", String(child.pid), "/T", "/F" ], { stdio: "ignore", windowsHide: true });
        } else if (!graceMs) {
            // No grace: the group at once, as a process about to exit cannot wait on a timer to do it
            _killGroup(child);
        } else {
            process.kill(child.pid, "SIGTERM");
            setTimeout(() => _killGroup(child), graceMs).unref();
        }
    } catch (e) {
        // Already gone
    }
}

/**
 * Runs the built CLI from core/ -- through nyc when `nyc` is set, which with core's .nycrc writes no
 * report of its own, as core's test:node does before its `tripwire coverage-report` -- and resolves
 * with what it printed, its stdout and stderr in the order it wrote them. A run that fails, is killed
 * or times out rejects, so it never becomes an image of a broken run with the lines that would say so
 * cleaned away; one that times out is ended along with everything it started.
 *
 * `options` stand in for the CLI, its working directory, the time limit and the grace a hung run is
 * given (see killTree), for the tests.
 */
function runCore(args, nyc, options) {
    if (stopping) {
        return Promise.reject(new Error("tripwire " + args.join(" ") + " was not started: the images are being stopped"));
    }

    const opts = options || {};
    const cli = opts.cli || CLI;
    const timeoutMs = opts.timeoutMs || RUN_TIMEOUT_MS;
    const graceMs = opts.graceMs || KILL_GRACE_MS;
    const command = nyc
        ? [ require.resolve("nyc/bin/nyc.js", { paths: [ CORE ] }), process.execPath, cli ].concat(args)
        : [ cli ].concat(args);
    // One file for both streams, so a warning lands where it was written rather than after it all
    const capture = path.join(os.tmpdir(), "tripwire-tour-" + process.pid + "-" + Date.now() + ".log");
    const fd = fs.openSync(capture, "w");

    return new Promise((resolve, reject) => {
        let child;
        try {
            child = spawn(process.execPath, command, {
                cwd: opts.cwd || CORE,
                env: runEnv({ FORCE_COLOR: "1" }),
                stdio: [ "ignore", fd, fd ],
                // Its own process group on posix, so a hung run can be ended whole (see killTree)
                detached: process.platform !== "win32",
                windowsHide: true
            });
        } finally {
            fs.closeSync(fd);
        }

        let settled = false;
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            killTree(child, graceMs);
        }, timeoutMs);
        const entry = { child: child, capture: capture };
        running.add(entry);

        const done = (code, signal, error) => {
            if (settled) {
                return;
            }

            settled = true;
            running.delete(entry);
            clearTimeout(timer);
            const output = fs.readFileSync(capture, "utf8");
            fs.rmSync(capture, { force: true });
            if (error || timedOut || signal || code !== 0) {
                const why = error ? error.message
                    : (timedOut ? "timed out after " + Math.round(timeoutMs / 1000) + "s"
                        : (signal ? "killed by " + signal : "exit code " + code));
                reject(new Error("tripwire " + args.join(" ") + " failed (" + why + "):\n" + output.split(/\r?\n/).slice(-30).join("\n")));
            } else {
                resolve(output);
            }
        };

        child.on("error", (err) => done(null, null, err));
        child.on("exit", (code, signal) => done(code, signal, null));
    });
}

function writeSvg(name, lines, title) {
    fs.writeFileSync(path.join(OUT_DIR, name), toSvg(lines, title), "utf8");
    console.log("  wrote " + name);
}

/** Runs each of `runs` in turn -- one at a time, as each starts a browser or a whole suite -- as transcript steps. */
async function runSteps(runs) {
    const steps = [];
    for (const run of runs) {
        steps.push({ display: displayCommand(run.nyc ? "npx nyc tripwire" : "npx tripwire", run.args), output: await runCore(run.args, run.nyc), cwd: CORE });
    }

    return steps;
}

async function terminalImages() {
    const targets = [ "node", "browser", "worker" ];

    // One file, spec reporter, on node: what the tests are
    writeSvg("one-file-node.svg", transcript(await runSteps([ { args: PROJECT.concat([ DEMO_FILE ]) } ])),
        "One of tripwire's own test files, run on node");

    // The same file on all three targets
    writeSvg("one-file-three-targets.svg", transcript(await runSteps(targets.map((target) => ({
        args: (target === "node" ? [] : [ "--target", target ]).concat(PROJECT, [ "--reporter", "dot", DEMO_FILE ])
    })))), "The same test file on node, in Chrome and in a web worker");

    // The whole suite, as core's own scripts run it
    writeSvg("whole-suite.svg", transcript(await runSteps(targets.map((target) => ({
        args: (target === "node" ? [] : [ "--target", target ]).concat([ "--type-check" ], PROJECT, [ "--reporter", "min", SUITE_GLOBS[target] ])
    })))), "tripwire's core suite on node, in Chrome and in a web worker");

    // Coverage, measured as core's own scripts measure it: a flag on the browser target, and on node
    // the nyc wrapper followed by tripwire's coverage-report, which counts files TypeScript erased
    // entirely the way the browser target does (core's erasedCoverageMode). Each prints a summary
    writeSvg("coverage.svg", transcript(await runSteps([
        { args: [ "--target", "browser", "--coverage", "--coverage-reporter", "text-summary" ].concat(PROJECT, [ "--reporter", "min", SUITE_GLOBS.browser ]) },
        { args: PROJECT.concat([ "--reporter", "min", SUITE_GLOBS.node ]), nyc: true },
        { args: [ "coverage-report", "--coverage-reporter", "text-summary" ] }
    ])), "Coverage of tripwire's core: --coverage in Chrome, nyc and coverage-report on node");
}

// The theme the images' run is drawn in: the page's own defaults, set on the command line so that no
// config file changes the images. It is also what NO_CHOICES posts: choosing the run's own value is
// how a choice is forgotten.
const RUN_THEME = "system,standard,100%";
const NO_CHOICES = { scheme: "system", vision: "standard", zoom: 100 };

/**
 * Starts the CLI in manual launch mode on the fixture, resolving with its runner URL and a stop() --
 * or rejecting, with all it printed, if it exits or prints no URL within a minute.
 */
function startRunner() {
    if (stopping) {
        return Promise.reject(new Error("The runner was not started: the images are being stopped"));
    }

    const child = spawn(process.execPath, [ CLI, "--target", "browser", "--browser-launch", "manual", "--browser-theme", RUN_THEME, "-p", "./tsconfig.json", "./specs/**/*.spec.ts" ], {
        cwd: FIXTURE,
        env: runEnv(),
        stdio: [ "ignore", "pipe", "pipe" ],
        windowsHide: true
    });
    const entry = { child: child, capture: null };
    running.add(entry);
    child.on("exit", () => running.delete(entry));
    let output = "";
    let started = false;

    return new Promise((resolve, reject) => {
        const fail = (why) => {
            clearTimeout(timer);
            child.kill();
            reject(new Error("The runner " + why + ":\n" + output));
        };
        const timer = setTimeout(() => fail("printed no URL"), 60000);

        child.stderr.on("data", (data) => {
            output += data;
        });
        child.on("exit", (code) => {
            if (!started) {
                fail("exited (code " + code + ") before printing its URL");
            }
        });
        child.on("error", (err) => fail("could not start: " + err.message));
        child.stdout.on("data", (data) => {
            output += data;
            const match = /Runner URL:\s*(http:\/\/\S+\/__tripwire__\/browser)/.exec(output.replace(/\x1b\[[0-9;]*m/g, ""));
            if (match && !started) {
                started = true;
                clearTimeout(timer);
                resolve({ url: match[1], stop: () => child.kill() });
            }
        });
    });
}

/**
 * Keeps `choices` (parts of an IBrowserUiTheme) as the fixture project's Appearance choices, as the
 * page's own Appearance panel does -- the next page load is drawn in them.
 */
async function keepAppearance(url, choices) {
    const response = await fetch(new URL("/api/ui-settings", url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(choices)
    });
    if (!response.ok) {
        throw new Error("The runner did not keep " + JSON.stringify(choices) + ": " + response.status + " " + await response.text());
    }
}

function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Scrolls the page to its top: its app shell, which is what scrolls (see the runner's base.css). */
async function toTop(page) {
    await page.evaluate(() => {
        document.getElementById("appShell").scrollTop = 0;
    });
}

/**
 * Makes the window as tall as the page, scrolled to its top. The page follows a run down to its
 * last result, and its app shell is the window's size and scrolls within it, so a screenshot shows
 * the whole page only in a window that holds all of it.
 */
async function fitWindow(page) {
    // Made as tall as the page until it stops growing -- its last rows can draw a frame or two after
    // the status line says the run is complete, as the page scrolls on to them -- then from the top
    let height = 0;
    for (let lp = 0; lp < 10; lp++) {
        await toTop(page);
        const now = await page.evaluate(() => document.getElementById("appShell").scrollHeight);
        if (now === height) {
            break;
        }

        height = now;
        await page.setViewport({ width: WIDE.width, height: height });
        await wait(300);
    }

    await toTop(page);
}

async function browserImages() {
    const runnerRequire = createRequire(path.join(RUNNER, "package.json"));
    const module = await import(pathToFileURL(runnerRequire.resolve("puppeteer")).href);
    const puppeteer = module.default || module;
    const runner = await startRunner();
    let browser = null;

    const shot = (name) => path.join(OUT_DIR, name);
    const loaded = async (page) => {
        await page.waitForFunction(() => /Run complete/.test((document.getElementById("status") || {}).textContent || ""), { timeout: 60000 });
        await wait(400);
    };

    try {
        // No choices left from a run before this one
        await keepAppearance(runner.url, NO_CHOICES);
        browser = await puppeteer.launch({ headless: true });
        const page = await browser.newPage();
        await page.emulateMediaFeatures([ { name: "prefers-color-scheme", value: "light" } ]);
        await page.setViewport(WIDE);
        await page.goto(runner.url, { waitUntil: "domcontentloaded" });
        await loaded(page);
        await fitWindow(page);

        await page.screenshot({ path: shot("browser-runner.png") });
        console.log("  wrote browser-runner.png");

        const failed = await page.$("#results .test-node.test-failed");
        await failed.screenshot({ path: shot("browser-failure.png") });
        console.log("  wrote browser-failure.png");

        await page.click("#scopeSelect");
        await page.type("#scopeSelect", "add");
        await wait(300);
        await page.screenshot({ path: shot("browser-scope.png"), clip: { x: 0, y: 0, width: WIDE.width, height: 250 } });
        console.log("  wrote browser-scope.png");
        await page.keyboard.press("Escape");
        await page.evaluate(() => {
            const input = document.getElementById("scopeSelect");
            input.value = "";
            input.blur();
        });

        // The Appearance panel as it opens, with all three of its settings in view -- the theme list,
        // which would lie over the others, closed, and the mouse away from it
        await toTop(page);
        await page.click("#actionsBtn");
        await page.click("#appearanceItem");
        await page.waitForFunction(() => document.activeElement && document.activeElement.id === "themeInput");
        await page.mouse.move(1, WIDE.height - 1);
        await wait(300);
        const clip = await page.evaluate(() => {
            const panel = document.getElementById("appearancePanel").getBoundingClientRect();
            const button = document.getElementById("actionsBtn").getBoundingClientRect();
            // A margin above and to the right, where the page is its header and edge; only enough left of
            // and below the panel for its border and rounded corners, as the page behind it holds text
            // a wider crop would cut through. Whole pixels, outward, so no edge is cut by rounding.
            const margin = 16;
            const edge = 3;
            const left = Math.max(0, Math.floor(Math.min(panel.left, button.left) - edge));
            const top = Math.max(0, Math.floor(Math.min(panel.top, button.top) - margin));
            return {
                x: left,
                y: top,
                width: Math.min(window.innerWidth, Math.ceil(Math.max(panel.right, button.right) + margin)) - left,
                height: Math.ceil(Math.max(panel.bottom, button.bottom) + edge) - top
            };
        });
        await page.screenshot({ path: shot("browser-appearance.png"), clip: clip });
        console.log("  wrote browser-appearance.png");
        await page.keyboard.press("Escape");

        // Dark, chosen as the panel would
        await keepAppearance(runner.url, { scheme: "dark" });
        await page.setViewport(WIDE);
        await page.reload({ waitUntil: "domcontentloaded" });
        await loaded(page);
        await fitWindow(page);
        await page.screenshot({ path: shot("browser-dark.png") });
        console.log("  wrote browser-dark.png");

        // A phone in low light with the color-blind palette, Failed only and Target folded into the
        // menu
        await keepAppearance(runner.url, { scheme: "dim", vision: "colorblind" });
        await page.setViewport({ width: 390, height: 760 });
        await page.reload({ waitUntil: "domcontentloaded" });
        await loaded(page);
        await toTop(page);
        await page.click("#actionsBtn");
        await wait(300);
        await page.screenshot({ path: shot("browser-phone.png") });
        console.log("  wrote browser-phone.png");
    } finally {
        // The fixture's choices back to none, then the runner: a browser that fails to close must
        // not leave it running
        await keepAppearance(runner.url, NO_CHOICES).catch((e) => console.error("  could not clear the fixture's Appearance choices: " + e.message));
        runner.stop();
        if (browser) {
            await browser.close().catch(() => { /* already gone */ });
        }
    }
}

async function main() {
    if (!fs.existsSync(CLI)) {
        console.error("Built CLI not found at " + CLI + " -- run the runner build first.");
        process.exitCode = 1;
        return;
    }

    const only = process.argv[2];
    fs.mkdirSync(OUT_DIR, { recursive: true });
    [ "SIGINT", "SIGTERM" ].forEach((signal) => {
        process.on(signal, () => {
            if (stopping) {
                // Asked again: no more waiting on the runs to close what they opened
                running.forEach((entry) => {
                    killTree(entry.child, 0);
                    if (entry.capture) {
                        fs.rmSync(entry.capture, { force: true });
                    }
                });
                process.exit(130);
            }

            // Nothing more starts -- a stop between two runs ends the next before it begins
            stopping = true;
            console.error("Stopped: ending the runs going now");
            // Asked to stop first, so puppeteer closes the Chrome it launched (see killTree), whose
            // group is killed once the grace is over -- which this process stays for
            running.forEach((entry) => killTree(entry.child, KILL_GRACE_MS));
            setTimeout(() => {
                running.forEach((entry) => {
                    if (entry.capture) {
                        fs.rmSync(entry.capture, { force: true });
                    }
                });
                process.exit(130);
            }, KILL_GRACE_MS + 200);
        });
    });
    if (only !== "browser") {
        await terminalImages();
    }

    if (only !== "terminal") {
        await browserImages();
    }
    console.log("Done -> " + path.relative(REPO, OUT_DIR));
}

// Only regenerate the images when executed as a script, so the tests can load the helpers without
// overwriting the committed images.
if (require.main === module) {
    main().catch((e) => {
        console.error(e);
        process.exitCode = 1;
    });
}

module.exports = {
    REPO, CORE, CLI, OUT_DIR, DEMO_FILE, SUITE_GLOBS, PROMPT, DROP, RUN_THEME, NO_CHOICES,
    displayCommand, cleanOutput, transcript, runCore
};
