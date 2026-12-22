/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as path from "path";
import { assert } from "@nevware21/tripwire";
import { SIGNAL_ALIVE, SIGNAL_NAME } from "../../../src/shared/liveness";
import { hashSelectionValue } from "../../../src/ux/browser/ui/urlState";
import { stubDocument, stubEvent, textOf } from "../support/uxDom";

/**
 * The interactive runner page itself: it starts the test frame (browser target) or the worker (worker
 * target), runs the tests once they are found, draws what they report, and sends the results back to
 * the CLI. The page starts as it loads and reads its target from the URL once, so each test loads a
 * fresh copy of the page's modules, with its own elements, URL, `fetch`, timers and workers stood in
 * for. The copies this suite's other files loaded are put back afterwards.
 */

const UI_DIR = path.resolve(__dirname, "../../../src/ux/browser/ui");

const DISCOVERY = {
    suites: [ "frame suite" ],
    tests: [
        { suiteTitle: "frame suite", testName: "passes", fullTitle: "frame suite > passes" },
        { suiteTitle: "frame suite", testName: "fails", fullTitle: "frame suite > fails" }
    ]
};

const LIFECYCLE = [
    { kind: "suiteStart", suiteParts: [ "frame suite" ] },
    { kind: "testStart", suiteParts: [ "frame suite" ], testName: "passes" },
    { kind: "assert", suiteParts: [ "frame suite" ], testName: "passes", passed: true, label: "equal" },
    { kind: "testDone", suiteParts: [ "frame suite" ], testName: "passes", endStatus: "passed", durationMs: 1 },
    { kind: "testStart", suiteParts: [ "frame suite" ], testName: "fails" },
    { kind: "testDone", suiteParts: [ "frame suite" ], testName: "fails", endStatus: "failed", durationMs: 2, endErrorText: "boom" },
    { kind: "suiteDone", suiteParts: [ "frame suite" ], durationMs: 3 },
    null
];

interface IPage {
    registry: { [id: string]: any };
    document: any;
    state: any;
    logging: any;
    listeners: { [type: string]: (evt: any) => void };
    // Every window listener, by type, in the order added -- `listeners` keeps only the last of each
    allListeners: { [type: string]: Array<(evt: any) => void> };
    parentPosts: any[];
    framePosts: any[];
    // The origin each of `framePosts` was posted to
    frameOrigins: string[];
    fetches: Array<{ url: string, init: any }>;
    intervals: Array<() => void>;
    workers: any[];
    hashWrites: string[];
    location: any;
    generation: number | null | "fail" | "error";
    workerThrows: string;
    // Answers the worker payload requests held back by `holdPayload`, oldest first
    payloadWaits: Array<() => void>;
    frame(): any;
    status(): string;
    // What the current test frame sends, from its own window, on the page's own origin
    message(data: any): void;
    // The page's own intervals it has since ended, by the id `intervals` gave each
    clearedIntervals: number[];
}

// The origin the page is served from, which its test frame shares
const ORIGIN = "http://localhost:4321";

// What the status line says after a run's totals
const AGAIN = ". Run again, or choose Finish & Stop Server from the More actions menu to send the result to the CLI.";
// The status of a run held while the page is hidden, and the note on a run the page was hidden during
const HELD = "Ready. The run starts once this page is shown: a browser slows a hidden page's timers, which times tests out.";
const HIDDEN_NOTE = "This page was hidden during the run: a browser runs a hidden page's timers about once a second, " +
    "so a test that waits on a few of them in a row may have timed out. Run it again with the page in view.";

describe("ux client", function () {
    this.timeout(30000);

    const g = globalThis as any;
    const GLOBALS = [ "document", "window", "location", "history", "fetch", "requestAnimationFrame", "Worker", "clearInterval" ];
    let saved: { [name: string]: any };
    let orgConsole: { [level: string]: any };
    let pages: IPage[];

    // Lets the page's promises, and the zero-delay timers they wait on, run
    async function settle(): Promise<void> {
        for (let round = 0; round < 2; round++) {
            for (let lp = 0; lp < 10; lp++) {
                await new Promise((resolve) => setImmediate(resolve));
            }

            await new Promise((resolve) => setTimeout(resolve, 0));
        }
    }

    interface ILoadOptions {
        // The URL hash the page loads with
        hash?: string;
        // Elements the page does not have
        omit?: string[];
        // Sending the result to the CLI fails
        resultFails?: boolean;
        // The server answers the result with this status and error, rather than taking it
        resultAnswer?: { status: number, error?: string };
        // The worker payload is only sent once the test answers it, through `payloadWaits`
        holdPayload?: boolean;
        // The server answers the payload request with an error
        payloadFails?: boolean;
    }

    // The window of the page's current test frame, which is where its messages come from
    function frameWindow(page: IPage): any {
        const frame = page.frame();
        if (frame && !frame.contentWindow) {
            frame.contentWindow = {
                postMessage: (msg: any, origin: string) => {
                    page.framePosts.push(msg);
                    page.frameOrigins.push(origin);
                }
            };
        }

        return frame ? frame.contentWindow : undefined;
    }

    function loadPage(pathname: string, search?: string, bodyAttrs?: { [name: string]: string }, options?: ILoadOptions): IPage {
        const opts = options || {};
        const page: IPage = {
            registry: {},
            document: null,
            state: null,
            logging: null,
            listeners: {},
            allListeners: {},
            parentPosts: [],
            framePosts: [],
            frameOrigins: [],
            fetches: [],
            intervals: [],
            workers: [],
            hashWrites: [],
            location: null,
            generation: null,
            workerThrows: "",
            payloadWaits: [],
            clearedIntervals: [],
            frame: () => page.registry.testFrameContainer.kids[page.registry.testFrameContainer.kids.length - 1],
            status: () => page.registry.status.textContent,
            message: (data: any) => page.listeners.message({ data: data, source: frameWindow(page), origin: ORIGIN })
        };

        page.location = { href: ORIGIN + pathname + (search || "") + (opts.hash || ""), origin: ORIGIN, host: "localhost:4321", pathname: pathname, search: search || "", hash: opts.hash || "" };
        page.document = stubDocument(page.registry, true);
        const getElementById = page.document.getElementById;
        page.document.getElementById = (id: string) => ((opts.omit || []).indexOf(id) !== -1 ? null : getElementById(id));
        Object.keys(bodyAttrs || {}).forEach((name) => page.document.body.setAttribute(name, bodyAttrs[name]));

        g.document = page.document;
        g.location = page.location;
        g.history = { replaceState: (_state: any, _title: string, url: string) => page.hashWrites.push(url) };
        g.window = {
            addEventListener: (type: string, fn: (evt: any) => void) => {
                page.listeners[type] = fn;
                (page.allListeners[type] = page.allListeners[type] || []).push(fn);
            },
            parent: { postMessage: (msg: any) => page.parentPosts.push(msg) }
        };
        g.requestAnimationFrame = (cb: () => void) => {
            Promise.resolve().then(cb);
            return 1;
        };
        g.fetch = (url: string, init?: any) => {
            page.fetches.push({ url: url, init: init });
            if (url.indexOf("/__tripwire__/check-fresh") !== -1) {
                if (page.generation === "error") {
                    return Promise.reject(new Error("offline"));
                }

                return Promise.resolve({ ok: page.generation !== "fail", json: () => Promise.resolve({ generation: page.generation }) });
            }

            if (opts.resultFails && url.indexOf("/api/result") !== -1) {
                return Promise.reject(new Error("the CLI went away"));
            }

            if (opts.resultAnswer && url.indexOf("/api/result") !== -1) {
                const answer = opts.resultAnswer;
                return Promise.resolve({
                    ok: false,
                    status: answer.status,
                    json: () => answer.error !== undefined ? Promise.resolve({ error: answer.error }) : Promise.reject(new Error("not JSON"))
                });
            }

            if (url.indexOf("/api/payload-") !== -1 && opts.payloadFails) {
                return Promise.resolve({ ok: false, status: 500, json: () => Promise.reject(new Error("not JSON")) });
            }

            if (url.indexOf("/api/payload-") !== -1) {
                const response = { ok: true, json: () => Promise.resolve({ tripwireModuleId: "/tripwire", entryIds: [], settings: {} }) };
                if (opts.holdPayload) {
                    return new Promise((resolve) => page.payloadWaits.push(() => resolve(response)));
                }

                return Promise.resolve(response);
            }

            return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
        };
        g.Worker = function (this: any, url: string) {
            if (page.workerThrows) {
                throw new Error(page.workerThrows);
            }

            const worker: any = this;
            worker.url = url;
            worker.posted = [];
            worker.terminated = false;
            worker.postMessage = (msg: any) => worker.posted.push(msg);
            worker.terminate = () => {
                worker.terminated = true;
            };
            page.workers.push(worker);
        };

        // The page's intervals are the ids setInterval gave it below; node's own timers are objects
        const orgClearInterval = g.clearInterval;
        g.clearInterval = (id: any) => {
            if (typeof id === "number") {
                page.clearedIntervals.push(id);
                return;
            }

            return orgClearInterval(id);
        };

        // A fresh copy of the page, against elements of its own; this suite's other files keep theirs
        const loaded: { [key: string]: any } = {};
        Object.keys(require.cache).forEach((key) => {
            if (key.indexOf(UI_DIR) === 0) {
                loaded[key] = require.cache[key];
                delete require.cache[key];
            }
        });
        const orgRegistry = g.__tripwireUxDomStub;
        const orgSetInterval = g.setInterval;
        g.__tripwireUxDomStub = page.registry;
        g.setInterval = (fn: () => void) => {
            page.intervals.push(fn);
            return page.intervals.length;
        };

        try {
            require(path.join(UI_DIR, "client.ts"));
            page.state = require(path.join(UI_DIR, "state.ts"));
            page.logging = require(path.join(UI_DIR, "logging.ts"));
            pages.push(page);
        } finally {
            g.setInterval = orgSetInterval;
            g.__tripwireUxDomStub = orgRegistry;
            Object.keys(require.cache).forEach((key) => {
                if (key.indexOf(UI_DIR) === 0) {
                    delete require.cache[key];
                }
            });
            Object.keys(loaded).forEach((key) => {
                require.cache[key] = loaded[key];
            });

            // The page copies the console into its log panel, for good
            Object.keys(orgConsole).forEach((level) => {
                (console as any)[level] = orgConsole[level];
            });
        }

        // The test frame answers through its window
        if (page.registry.testFrameContainer && page.registry.testFrameContainer.kids.length) {
            frameWindow(page);
        }

        return page;
    }

    function posted(page: IPage, urlPart: string): any[] {
        return page.fetches.filter((call) => call.url.indexOf(urlPart) !== -1 && call.init && call.init.method === "POST")
            .map((call) => JSON.parse(call.init.body));
    }

    // Each message the page sent to the CLI's console, which prints them
    function loggedToCli(page: IPage, text: string): string[] {
        const messages: string[] = [];
        posted(page, "/api/log").forEach((body) => {
            (body.entries || []).forEach((entry: any) => {
                if (String(entry.message).indexOf(text) !== -1) {
                    messages.push(entry.message);
                }
            });
        });

        return messages;
    }

    // Hides or shows the page as a browser does: its visibilityState changes, then the document hears of it
    function setVisibility(page: IPage, visibility: string): void {
        page.document.visibilityState = visibility;
        (page.document.listeners.visibilitychange || []).forEach((listener: any) => listener.fn(stubEvent("visibilitychange")));
    }

    // How many times the page's log has the note on a run the page was hidden during
    function hiddenNotes(page: IPage): number {
        return textOf(page.registry.logs).split(HIDDEN_NOTE).length - 1;
    }

    async function readyAndRun(page: IPage): Promise<void> {
        page.message({ kind: "ready", discovery: DISCOVERY });
        page.message({ kind: "lifecycleBatch", events: LIFECYCLE });
        page.message({ kind: "runDone", summary: { total: 2, passed: 1, failed: 1 }, coverage: null });
        await settle();
    }

    beforeEach(() => {
        saved = {};
        GLOBALS.forEach((name) => {
            saved[name] = g[name];
        });
        orgConsole = { log: console.log, info: console.info, warn: console.warn, error: console.error };
        pages = [];
    });

    afterEach(async () => {
        // Anything the page left scheduled runs while its stand-ins are still there
        await settle();

        // A page sends what it logged to the CLI 50ms later, from a timer of its own -- by then the
        // stand-ins below are gone, and with no location the log URL cannot be resolved (an unhandled
        // rejection that ends the run). So each page sends it now, while they are still here.
        for (let lp = 0; lp < pages.length; lp++) {
            await pages[lp].logging.flushLogsNow();
        }
        GLOBALS.forEach((name) => {
            if (saved[name] === undefined) {
                delete g[name];
            } else {
                g[name] = saved[name];
            }
        });
    });

    describe("browser target", () => {
        it("lets a run that a reload cut short finish quietly, rather than fail the run that replaced it", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.message({ kind: "ready", discovery: DISCOVERY });
            await settle();
            assert.isTrue(page.state.running);

            page.registry.reloadBtn.click();
            await settle();

            assert.equal(textOf(page.registry.logs).indexOf("Reloaded"), -1);
            assert.equal(page.status(), "Reloading tests...", "not \"Run failed\"");
            assert.isFalse(page.state.running);

            page.message({ kind: "ready", discovery: DISCOVERY });
            await settle();
            assert.isTrue(page.state.running, "the new frame's run starts as usual");
        });

        it("keeps the new run going when the run a reload cut short settles only after it started", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.message({ kind: "ready", discovery: DISCOVERY });
            await settle();

            // The new frame is ready before the old run has heard that it was replaced
            page.registry.reloadBtn.click();
            page.message({ kind: "ready", discovery: DISCOVERY });
            await settle();

            assert.isTrue(page.state.running, "the old run's end leaves the new run running");
            assert.equal(page.status(), "Running tests in browser mode...");
        });

        it("ignores what the frame a reload replaced had already sent", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.message({ kind: "ready", discovery: DISCOVERY });
            const oldWindow = page.frame().contentWindow;

            page.registry.reloadBtn.click();
            page.listeners.message({ data: { kind: "lifecycleBatch", events: LIFECYCLE }, source: oldWindow, origin: ORIGIN });
            page.listeners.message({ data: { kind: "log", level: "warn", message: "from the old frame" }, source: oldWindow, origin: ORIGIN });
            page.listeners.message({ data: { kind: "ready", discovery: DISCOVERY }, source: oldWindow, origin: ORIGIN });
            page.listeners.message({ data: { kind: "log", message: "from another window" }, origin: ORIGIN });
            await settle();

            assert.equal(page.registry.results.kids.length, 0, "no results drawn");
            assert.equal(textOf(page.registry.logs).indexOf("from the old frame"), -1);
            assert.equal(textOf(page.registry.logs).indexOf("from another window"), -1);
            assert.isFalse(page.state.running, "the old frame cannot start a run");

            page.message({ kind: "ready", discovery: DISCOVERY });
            assert.isTrue(page.state.running, "the new frame can");
        });

        it("hears its test frame only on its own origin, and sends to it on that origin alone", async () => {
            const page = loadPage("/__tripwire__/browser");
            const frame = frameWindow(page);

            // The frame's window, navigated to another site's page or speaking for one
            page.listeners.message({ data: { kind: "ready", discovery: DISCOVERY }, source: frame, origin: "https://attacker.example" });
            page.listeners.message({ data: { kind: "log", message: "from another origin" }, source: frame, origin: "https://attacker.example" });
            await settle();
            assert.isFalse(page.state.running, "another origin cannot start a run");
            assert.equal(textOf(page.registry.logs).indexOf("from another origin"), -1);

            page.message({ kind: "ready", discovery: DISCOVERY });
            assert.isTrue(page.state.running, "the frame, on the page's own origin, can");
            assert.isTrue(page.framePosts.length > 0, "the run was asked of the frame");
            assert.deepEqual(page.frameOrigins.filter((origin) => origin !== "/"), [], "everything went to the page's own origin alone");
        });

        it("starts the test frame, hidden, and polls for changed files", () => {
            const page = loadPage("/__tripwire__/browser");
            const frame = page.frame();

            assert.equal(frame.tagName, "IFRAME");
            assert.equal(frame.id, "test-frame");
            assert.equal(frame.src, "http://localhost:4321/__tripwire__/test-frame?target=browser");
            assert.equal(frame.style.display, "none");
            assert.equal(page.status(), "Initializing...");
            assert.equal(page.intervals.length, 1);
            assert.equal(page.registry.targetSelect.value, "browser");
        });

        it("runs once the frame is ready, draws the results, and sends them to the CLI on Finish", async () => {
            const page = loadPage("/__tripwire__/browser");

            page.message({ kind: "ready", discovery: DISCOVERY });
            assert.deepEqual(page.framePosts, [ { kind: "run", selection: { suiteTitle: "", testTitle: "" } } ]);
            assert.isTrue(page.state.running);
            assert.equal(page.status(), "Running tests in browser mode...");

            page.message({ kind: "lifecycleBatch", events: LIFECYCLE });
            assert.includes(textOf(page.registry.results), "frame suite");
            assert.includes(textOf(page.registry.results), "Test failed -> boom");

            page.message({ kind: "runDone", summary: { total: 2, passed: 1, failed: 1 }, coverage: { a: 1 } });
            await settle();
            assert.equal(page.status(), "Run complete: 1 passed, 1 failed" + AGAIN, "its totals said as well as shown");
            assert.deepEqual(page.state.lastResult, { summary: { total: 2, passed: 1, failed: 1 }, coverage: { a: 1 } });

            page.registry.finishBtn.click();
            await settle();
            assert.deepEqual(posted(page, "/api/result"), [ { summary: { total: 2, passed: 1, failed: 1 }, coverage: { a: 1 } } ]);
            assert.equal(page.status(), "Completed. You can close this tab.");

            page.registry.finishBtn.click();
            await settle();
            assert.equal(posted(page, "/api/result").length, 1, "the result is only sent once");
        });

        it("asks the frame to stop when Run is clicked mid-run, and runs again when idle", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.message({ kind: "ready", discovery: DISCOVERY });

            page.registry.runBtn.click();
            assert.deepEqual(page.framePosts[1], { kind: "stop" });
            assert.equal(page.status(), "Stopping run...");

            page.message({ kind: "runDone", summary: {} });
            await settle();
            assert.equal(page.status(), "Run stopped: 0 passed" + AGAIN);

            page.registry.runBtn.click();
            assert.deepEqual(page.framePosts[2], { kind: "run", selection: { suiteTitle: "", testTitle: "" } });
        });

        it("reports tests the frame could not load, rather than wait for them forever", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.message({ kind: "runError", error: "SyntaxError: Unexpected token (spec.ts:3)" });
            await settle();

            assert.equal(page.status(), "Failed to load the tests. See logs below.");
            assert.includes(textOf(page.registry.logs), "SyntaxError: Unexpected token (spec.ts:3)");
            assert.isFalse(page.state.running);
            assert.isTrue(page.registry.runBtn.disabled, "there is nothing to run");
            assert.equal(posted(page, "/api/result").length, 0, "a page someone is looking at leaves the CLI to them");
        });

        it("still sends tests the frame could not load to the CLI's console when someone is looking at the page", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.message({ kind: "runError", error: "SyntaxError: Unexpected token (spec.ts:3)" });
            await new Promise((resolve) => setTimeout(resolve, 80));
            await settle();

            assert.equal(loggedToCli(page, "SyntaxError: Unexpected token (spec.ts:3)").length, 1, "the only word of it the terminal gets");
        });

        it("sends tests the frame could not load to the CLI when it finishes on its own, which is otherwise left waiting", async () => {
            const page = loadPage("/__tripwire__/browser", "?autofinish=1");
            page.message({ kind: "runError", error: "Cannot find module './missing'" });
            await settle();

            assert.includes(posted(page, "/api/result")[0].error, "Cannot find module './missing'");
            assert.isTrue(page.state.completed);
            assert.includes(textOf(page.registry.logs), "Cannot find module './missing'", "the page's own log still has it");
            assert.equal(loggedToCli(page, "Cannot find module").length, 0, "the CLI reports the result, so it is not printed above that as well");
        });

        it("holds the run a load of the tests starts while the page is hidden, and starts it once the page is shown", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.document.visibilityState = "hidden";
            page.message({ kind: "ready", discovery: DISCOVERY });
            await settle();

            assert.equal(page.status(), HELD);
            assert.isFalse(page.state.running);
            assert.equal(page.framePosts.length, 0, "nothing is asked of the frame");

            setVisibility(page, "visible");
            assert.deepEqual(page.framePosts, [ { kind: "run", selection: { suiteTitle: "", testTitle: "" } } ]);
            assert.isTrue(page.state.running);
            assert.equal(page.status(), "Running tests in browser mode...");

            page.message({ kind: "runDone", summary: { total: 2, passed: 2 } });
            await settle();
            setVisibility(page, "hidden");
            setVisibility(page, "visible");
            assert.equal(page.framePosts.length, 1, "it is started once");
            assert.equal(hiddenNotes(page), 0, "the page was shown throughout the run");
        });

        it("starts a held run when Run is clicked, and not again once the page is shown", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.document.visibilityState = "hidden";
            page.message({ kind: "ready", discovery: DISCOVERY });
            await settle();

            page.registry.runBtn.click();
            assert.equal(page.framePosts.length, 1);
            page.message({ kind: "runDone", summary: { total: 2, passed: 2 } });
            await settle();

            setVisibility(page, "visible");
            assert.equal(page.framePosts.length, 1, "the run it held has been run");
            assert.isFalse(page.state.running);
            assert.equal(hiddenNotes(page), 1, "it ran while the page was hidden");
        });

        it("drops a run it held for tests a reload replaced, and holds the reload's own", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.document.visibilityState = "hidden";
            page.message({ kind: "ready", discovery: DISCOVERY });
            await settle();

            page.registry.reloadBtn.click();
            setVisibility(page, "visible");
            assert.equal(page.framePosts.length, 0, "no run before the new frame is ready");
            assert.isFalse(page.state.running);

            setVisibility(page, "hidden");
            page.message({ kind: "ready", discovery: DISCOVERY });
            await settle();
            assert.equal(page.status(), HELD);
            assert.equal(page.framePosts.length, 0);

            setVisibility(page, "visible");
            assert.equal(page.framePosts.length, 1);
            assert.isTrue(page.state.running);
        });

        it("notes in the log a run the page was hidden during, once", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.message({ kind: "ready", discovery: DISCOVERY });
            setVisibility(page, "hidden");
            setVisibility(page, "visible");
            assert.equal(page.framePosts.length, 1, "a running run is not started again");

            page.message({ kind: "lifecycleBatch", events: LIFECYCLE });
            page.message({ kind: "runDone", summary: { total: 2, passed: 1, failed: 1 } });
            await settle();
            assert.equal(hiddenNotes(page), 1);
            assert.equal(page.status(), "Run complete: 1 passed, 1 failed" + AGAIN, "the status is the run's");

            page.registry.runBtn.click();
            page.message({ kind: "runDone", summary: { total: 2, passed: 2 } });
            await settle();
            assert.equal(hiddenNotes(page), 1, "not for a run the page was shown throughout");
        });

        it("notes a failed run the page was hidden during too", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.message({ kind: "ready", discovery: DISCOVERY });
            setVisibility(page, "hidden");
            page.message({ kind: "runError", error: "frame crashed" });
            await settle();

            assert.equal(page.status(), "Run failed. See logs below.");
            assert.equal(hiddenNotes(page), 1);
        });

        it("starts no run, when opened with ?hold=1, until Run is chosen, however often the tests load", async () => {
            const page = loadPage("/__tripwire__/browser", "?hold=1");
            page.message({ kind: "ready", discovery: DISCOVERY });
            await settle();

            assert.equal(page.status(), "Ready. Choose Run to start the tests.");
            assert.isFalse(page.state.running);
            assert.equal(page.framePosts.length, 0, "nothing is asked of the frame");
            assert.isFalse(page.registry.runBtn.disabled, "Run is there to choose");

            page.registry.reloadBtn.click();
            page.message({ kind: "ready", discovery: DISCOVERY });
            await settle();
            assert.equal(page.status(), "Ready. Choose Run to start the tests.", "a reload before Run holds too");
            assert.equal(page.framePosts.length, 0);

            page.registry.runBtn.click();
            assert.deepEqual(page.framePosts, [ { kind: "run", selection: { suiteTitle: "", testTitle: "" } } ]);
            page.message({ kind: "runDone", summary: { total: 2, passed: 2 } });
            await settle();

            page.registry.reloadBtn.click();
            page.message({ kind: "ready", discovery: DISCOVERY });
            await settle();
            assert.isTrue(page.state.running, "once Run was chosen, a load's run starts by itself again");
        });

        it("ignores ?hold=1 for a run that finishes on its own, which has no one to choose Run", async () => {
            const page = loadPage("/__tripwire__/browser", "?autofinish=1&hold=1");
            page.message({ kind: "ready", discovery: DISCOVERY });

            assert.isTrue(page.state.running);
        });

        it("neither holds nor notes a run that finishes on its own, whose browser does not slow its timers", async () => {
            const page = loadPage("/__tripwire__/browser", "?autofinish=1");
            page.document.visibilityState = "hidden";
            page.message({ kind: "ready", discovery: DISCOVERY });
            assert.isTrue(page.state.running);

            page.message({ kind: "runDone", summary: { total: 2, passed: 2 } });
            await settle();
            assert.deepEqual(posted(page, "/api/result"), [ { summary: { total: 2, passed: 2 } } ]);
            assert.equal(hiddenNotes(page), 0);
        });

        it("logs a run the frame failed, and ignores results nobody is waiting for", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.message({ kind: "runDone", summary: {} });
            page.message({ kind: "ready", discovery: DISCOVERY });

            page.message({ kind: "runError" });
            await settle();

            assert.equal(page.status(), "Run failed. See logs below.");
            assert.includes(textOf(page.registry.logs), "Unknown frame error");
        });

        it("draws progress sent one message at a time, logs what the frame logs, and ignores anything else", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.message({ kind: "ready", discovery: DISCOVERY });

            LIFECYCLE.filter(Boolean).forEach((evt) => page.message(evt));
            page.message({ kind: "log", level: "warn", message: "from the frame" });
            page.message({ kind: "log" });
            page.message({ kind: "unknown" });
            page.listeners.message({});
            page.listeners.message(null);
            await settle();

            assert.includes(textOf(page.registry.results), "passes");
            assert.includes(textOf(page.registry.logs), "from the frame");
        });

        it("runs a single test again from its rerun button, keeping the choice in the URL", async () => {
            const page = loadPage("/__tripwire__/browser");
            await readyAndRun(page);
            const buttons = page.registry.results.querySelectorAll(".rerun-btn");
            const testButton = buttons.filter((btn: any) => btn.getAttribute("data-rerun-test") === "frame suite > passes")[0];

            const evt = stubEvent("click");
            testButton.dispatchEvent(evt);

            assert.isTrue(evt.defaultPrevented);
            assert.deepEqual(page.framePosts[page.framePosts.length - 1], { kind: "run", selection: { suiteTitle: "", testTitle: "frame suite > passes" } });
            assert.equal(page.registry.scopeSelect.value, "frame suite > passes");
            assert.equal(page.hashWrites.length, 1);

            const runs = page.framePosts.length;
            testButton.click();
            assert.equal(page.framePosts.length, runs, "not while a run is going");
            page.message({ kind: "lifecycleBatch", events: LIFECYCLE });
            page.message({ kind: "runDone", summary: {} });
            await settle();

            // The run drew the tree afresh: the buttons from before it are gone with the old one
            assert.isFalse(page.registry.results.contains(testButton), "cleared away");
            page.registry.results.querySelectorAll(".rerun-btn").filter((btn: any) => !btn.getAttribute("data-rerun-test"))[0].click();
            assert.deepEqual(page.framePosts[page.framePosts.length - 1].selection, { suiteTitle: "frame suite", testTitle: "" });

            page.message({ kind: "lifecycleBatch", events: LIFECYCLE });
            page.message({ kind: "runDone", summary: {} });
            await settle();
            page.registry.results.querySelector(".test-label").click();
            page.registry.results.click();
            assert.equal(page.framePosts.length, runs + 1, "a click that is not on a rerun button runs nothing");
        });

        it("restores the scope from the URL once the tests are found", () => {
            const page = loadPage("/__tripwire__/browser", "", {}, { hash: "#test=" + hashSelectionValue("frame suite > passes") });

            page.message({ kind: "ready", discovery: DISCOVERY });

            assert.deepEqual(page.framePosts[0].selection, { suiteTitle: "", testTitle: "frame suite > passes" });
        });

        it("keeps the URL's scope through a reload before the tests were first found", async () => {
            const page = loadPage("/__tripwire__/browser", "", {}, { hash: "#test=" + hashSelectionValue("frame suite > passes") });

            // Before the first discovery the Scope box is still empty: it is not what the URL scoped
            page.registry.reloadBtn.click();
            await settle();
            page.message({ kind: "ready", discovery: DISCOVERY });

            assert.deepEqual(page.framePosts[page.framePosts.length - 1].selection, { suiteTitle: "", testTitle: "frame suite > passes" });
            assert.equal(page.registry.scopeSelect.value, "frame suite > passes");
        });

        it("asks nothing more of the server once Finish has stopped it", async () => {
            const page = loadPage("/__tripwire__/browser");
            // The menu's links, as the page has them
            page.registry.filesItem.setAttribute("href", "/");
            page.registry.helpItem.setAttribute("href", "/__tripwire__/help");
            await readyAndRun(page);
            assert.equal(page.registry.helpItem.getAttribute("aria-disabled"), "false", "the links work while there is a server");

            page.registry.finishBtn.click();
            await settle();
            assert.equal(page.status(), "Completed. You can close this tab.");
            assert.deepEqual(page.clearedIntervals, [ 1 ], "the poll for changed files is ended");
            assert.isTrue(page.registry.runBtn.disabled, "nor can the tests be run again");
            assert.equal(page.registry.reloadBtn.getAttribute("aria-disabled"), "true", "or reloaded");
            assert.isTrue(page.registry.targetSelect.disabled, "or the page switched to a target there is no server for");
            const reruns = page.registry.results.querySelectorAll(".rerun-btn");
            assert.isTrue(reruns.length > 0 && reruns.every((btn: any) => btn.disabled), "or any result run again");
            assert.isTrue(reruns.every((btn: any) => /\(unavailable: Finish has stopped the server\)$/.test(btn.getAttribute("aria-label")) && btn.title === btn.getAttribute("aria-label")),
                "each saying why, to a screen reader and as its title");
            [ page.registry.filesItem, page.registry.helpItem ].forEach((link: any) => {
                assert.equal(link.getAttribute("aria-disabled"), "true", "nor its file listing or help opened: " + link.id);
                assert.isFalse(link.hasAttribute("href"), "by any click, a middle one too: " + link.id);
            });

            const asked = page.fetches.length;
            const posts = page.framePosts.length;
            page.generation = 7;
            page.intervals[0]();
            page.registry.reloadBtn.click();
            reruns[0].click();
            await settle();
            assert.equal(page.fetches.length, asked, "a poll already queued asks nothing");
            assert.equal(page.status(), "Completed. You can close this tab.", "and a reload does nothing");
            assert.equal(page.framePosts.length, posts, "nor does a run again, even one clicked anyway");
            assert.includes(textOf(page.registry.results), "frame suite", "and the results sent stay as they were");
        });

        it("lets the results be run again should Finish fail to reach the CLI", async () => {
            const page = loadPage("/__tripwire__/browser", "", {}, { resultFails: true });
            page.registry.helpItem.setAttribute("href", "/__tripwire__/help");
            await readyAndRun(page);

            page.registry.finishBtn.click();
            await settle();
            assert.isFalse(page.state.completed);
            assert.equal(page.registry.helpItem.getAttribute("href"), "/__tripwire__/help", "the help still opens");
            assert.equal(page.registry.helpItem.getAttribute("aria-disabled"), "false");
            assert.isTrue(page.registry.results.querySelectorAll(".rerun-btn").every((btn: any) => !btn.disabled));
            assert.isTrue(page.registry.results.querySelectorAll(".rerun-btn").every((btn: any) => btn.getAttribute("aria-label").indexOf("unavailable") === -1),
                "and named as they were");
            assert.isFalse(page.registry.targetSelect.disabled);
        });

        it("shows the tests a Stop never ran as skipped, in the totals, the tree and the status line", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.message({ kind: "ready", discovery: DISCOVERY });

            page.registry.runBtn.click();
            page.message({ kind: "lifecycleBatch", events: [
                { kind: "suiteStart", suiteParts: [ "frame suite" ] },
                { kind: "testStart", suiteParts: [ "frame suite" ], testName: "passes" },
                { kind: "testDone", suiteParts: [ "frame suite" ], testName: "passes", endStatus: "passed", durationMs: 1 },
                { kind: "testDone", suiteParts: [ "frame suite" ], testName: "fails", endStatus: "skipped", durationMs: 0 },
                { kind: "suiteDone", suiteParts: [ "frame suite" ], durationMs: 3 }
            ] });
            page.message({ kind: "runDone", summary: { total: 2, passed: 1, failed: 0, skipped: 1 } });
            await settle();

            assert.equal(textOf(page.registry.results).indexOf("Test failed"), -1, "the test it never started is no failure");
            assert.includes(textOf(page.registry.runSummary), "1 skipped");
            assert.equal(textOf(page.registry.runSummary).indexOf("failed"), -1);
            assert.equal(page.status(), "Run stopped: 1 passed, 1 skipped" + AGAIN);
        });

        it("ends, as the run does, a suite the run sent no suiteDone for", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.message({ kind: "ready", discovery: DISCOVERY });

            page.registry.runBtn.click();
            page.message({ kind: "lifecycleBatch", events: [
                { kind: "suiteStart", suiteParts: [ "frame suite" ] },
                { kind: "testStart", suiteParts: [ "frame suite" ], testName: "passes" },
                { kind: "testDone", suiteParts: [ "frame suite" ], testName: "passes", endStatus: "passed", durationMs: 1 }
            ] });
            const suite = page.state.suiteState["frame suite"];
            assert.equal(suite.chip.textContent, "running 1/1", "its next test may yet start");

            page.message({ kind: "runDone", summary: { total: 1, passed: 1, failed: 0 } });
            await settle();

            assert.equal(suite.chip.textContent, "passed");
            assert.isFalse(page.state.running);
        });

        it("puts the test frame in the body of a page without a frame container", () => {
            const page = loadPage("/__tripwire__/browser", "", {}, { omit: [ "testFrameContainer" ] });

            assert.equal(page.document.body.kids[0].id, "test-frame");
        });

        it("offers the suites and tests it found as scope suggestions", () => {
            const page = loadPage("/__tripwire__/browser");
            page.message({ kind: "ready", discovery: DISCOVERY });

            page.registry.scopeSelect.value = "pass";
            page.registry.scopeSelect.dispatchEvent(stubEvent("input"));

            assert.includes(textOf(page.registry.scopeSelectList), "frame suite > passes");
        });

        it("keeps Finish available when the result cannot be sent to the CLI", async () => {
            const page = loadPage("/__tripwire__/browser", "", {}, { resultFails: true });
            await readyAndRun(page);

            page.registry.finishBtn.click();
            await settle();

            assert.equal(page.status(), "Failed to send result to CLI. Check connection and retry.");
            assert.isFalse(page.state.completed);
        });

        it("says why the CLI refused the result, rather than that the run is done", async () => {
            const refused = "only the runner's own page may send to this server";
            const page = loadPage("/__tripwire__/browser", "", {}, { resultAnswer: { status: 403, error: refused } });
            await readyAndRun(page);

            page.registry.finishBtn.click();
            await settle();
            assert.equal(page.status(), "The CLI did not take the result: " + refused);
            assert.isFalse(page.state.completed, "Finish may be tried again");
        });

        it("names the status of a refusal that is not JSON", async () => {
            const page = loadPage("/__tripwire__/browser", "", {}, { resultAnswer: { status: 502 } });
            await readyAndRun(page);

            page.registry.finishBtn.click();
            await settle();
            assert.equal(page.status(), "The CLI did not take the result: HTTP 502");
            assert.isFalse(page.state.completed);
        });

        it("ends, saying why, when the result was far too long to keep, which ended the run with that error", async () => {
            const tooLong = "the run's result was not kept: it is longer than 512 MB";
            const page = loadPage("/__tripwire__/browser", "", {}, { resultAnswer: { status: 413, error: tooLong } });
            await readyAndRun(page);

            page.registry.finishBtn.click();
            await settle();
            assert.equal(page.status(), "The run ended without its result: " + tooLong + ". You can close this tab.", "not that it completed");
            assert.isTrue(page.state.completed, "the CLI has ended: there is nothing to send again");
        });

        it("reloads the frame when the build changes, unless auto reload is off or a run is going", async () => {
            const page = loadPage("/__tripwire__/browser");
            const poll = page.intervals[0];
            await readyAndRun(page);
            const firstFrame = page.frame();

            page.generation = 1;
            poll();
            await settle();
            assert.equal(page.frame(), firstFrame, "the first answer is only remembered");

            page.generation = "fail";
            poll();
            page.generation = "error";
            poll();
            await settle();
            assert.equal(page.frame(), firstFrame);

            page.registry.autoReloadItem.click();
            assert.equal(page.registry.autoReloadItem.getAttribute("aria-checked"), "false", "the menu entry is ticked while it is on");
            page.generation = 2;
            poll();
            await settle();
            assert.isFalse(page.state.autoReloadEnabled);
            assert.equal(page.frame(), firstFrame, "auto reload is off");

            page.registry.autoReloadItem.click();
            assert.equal(page.registry.autoReloadItem.getAttribute("aria-checked"), "true");
            poll();
            await settle();
            assert.notEqual(page.frame(), firstFrame);
            assert.equal(page.registry.testFrameContainer.kids.length, 1, "the old frame is gone");
            assert.equal(page.status(), "Reloading tests...");
        });

        it("reloads on the Reload button, giving up the run in progress", async () => {
            const page = loadPage("/__tripwire__/browser");
            page.message({ kind: "ready", discovery: DISCOVERY });
            const firstFrame = page.frame();

            page.registry.reloadBtn.click();
            await settle();

            assert.isFalse(page.state.running);
            assert.notEqual(page.frame(), firstFrame, "a new frame");
        });

        it("clears the results and the logs, and filters to failed tests, from the toolbar", async () => {
            const page = loadPage("/__tripwire__/browser");
            await readyAndRun(page);

            page.registry.failedOnlyToggle.checked = true;
            page.registry.failedOnlyToggle.dispatchEvent(stubEvent("change"));
            page.registry.clearResultsBtn.click();
            page.registry.clearLogsBtn.click();

            assert.equal(page.registry.results.kids.length, 0);
            assert.equal(page.registry.assertCount.textContent, "0 assertions");
        });

        it("shows the run's totals, the failed count turning Failed only on and off", async () => {
            const page = loadPage("/__tripwire__/browser");
            await readyAndRun(page);
            const summary = page.registry.runSummary;
            const failedChip = () => summary.querySelector(".summary-failed");

            assert.isFalse(summary.hidden);
            assert.deepEqual(summary.kids.filter((kid: any) => !kid.hidden).map(textOf), [ "1 passed", "1 failed" ], "no skipped count, nor a duration, until there is one");
            assert.equal(failedChip().getAttribute("aria-pressed"), "false");

            summary.kids[0].click();
            assert.isFalse(page.registry.failedOnlyToggle.checked, "only the failed count is a toggle");

            failedChip().click();
            assert.isTrue(page.registry.failedOnlyToggle.checked);
            assert.equal(failedChip().getAttribute("aria-pressed"), "true");
            assert.equal(page.registry.filterNote.textContent, "1 passing test hidden by Failed only");
            assert.isFalse(page.registry.filterNote.hidden);

            failedChip().click();
            assert.isFalse(page.registry.failedOnlyToggle.checked);
            assert.equal(failedChip().getAttribute("aria-pressed"), "false");
            assert.isTrue(page.registry.filterNote.hidden);

            page.registry.failedOnlyToggle.checked = true;
            page.registry.failedOnlyToggle.dispatchEvent(stubEvent("change"));
            assert.equal(failedChip().getAttribute("aria-pressed"), "true", "the checkbox keeps the chip in step");
        });

        it("lets Failed only's stand-in in the actions menu change it, as its checkbox would", async () => {
            const page = loadPage("/__tripwire__/browser");
            await readyAndRun(page);
            const resizes = page.allListeners.resize || [];
            assert.equal(resizes.length, 2, "the folded controls, and the compact layout, are each fitted again as the window is resized");
            g.window.innerWidth = 390;
            g.window.innerHeight = 900;
            resizes.forEach((fn) => fn({}));
            assert.isTrue(page.registry.appShell.classList.contains("layout-narrow"), "a phone's width takes the compact layout, on the app shell");
            assert.equal(page.registry.failedOnlyItem.getAttribute("aria-checked"), "false");

            page.registry.failedOnlyItem.click();
            assert.isTrue(page.registry.failedOnlyToggle.checked);
            assert.equal(page.registry.failedOnlyItem.getAttribute("aria-checked"), "true");
            assert.equal(page.registry.filterNote.textContent, "1 passing test hidden by Failed only");
            assert.equal(page.registry.runSummary.querySelector(".summary-failed").getAttribute("aria-pressed"), "true");

            page.registry.runSummary.querySelector(".summary-failed").click();
            assert.equal(page.registry.failedOnlyItem.getAttribute("aria-checked"), "false", "the failed count keeps the stand-in in step too");
        });

        it("says under the title which target and server this is, and how many tests it found", () => {
            const page = loadPage("/__tripwire__/browser");

            page.message({ kind: "ready", discovery: DISCOVERY });

            assert.equal(page.registry.appMeta.textContent, "Browser target · localhost:4321 · 2 tests");
        });

        it("switches to the other target, keeping the rest of the URL", () => {
            const page = loadPage("/__tripwire__/browser", "?x=1");

            page.registry.targetSelect.dispatchEvent(stubEvent("change"));
            assert.equal(page.location.href, "http://localhost:4321/__tripwire__/browser?x=1", "the same target changes nothing");

            page.registry.targetSelect.value = "worker";
            page.registry.targetSelect.dispatchEvent(stubEvent("change"));
            assert.equal(page.location.href, "/__tripwire__/worker?x=1");
            assert.equal(page.status(), "Switching to worker target...");
        });

        it("keeps the scope picker's choice in the URL, and clears it", async () => {
            const page = loadPage("/__tripwire__/browser");
            await readyAndRun(page);

            page.registry.scopeSelect.value = "frame suite";
            page.registry.scopeSelect.dispatchEvent(stubEvent("change"));
            assert.equal(page.hashWrites.length, 1);

            page.registry.clearScopeBtn.click();
            assert.equal(page.registry.scopeSelect.value, "");
            assert.equal(page.hashWrites.length, 2);
            assert.equal(page.document.activeElement, page.registry.runBtn);

            page.registry.runBtn.click();
            page.registry.scopeSelect.value = "frame suite";
            page.registry.clearScopeBtn.click();
            assert.equal(page.registry.scopeSelect.value, "frame suite", "not while a run is going");
        });

        it("sends the result to the CLI by itself when it finishes on its own", async () => {
            const page = loadPage("/__tripwire__/browser", "?autofinish=1");

            assert.equal(page.frame().src, "http://localhost:4321/__tripwire__/test-frame?target=browser&autofinish=1");
            assert.equal(page.intervals.length, 0, "nothing to reload");

            await readyAndRun(page);
            assert.deepEqual(posted(page, "/api/result"), [ { summary: { total: 2, passed: 1, failed: 1 }, coverage: null } ]);
        });

        it("sends a failed run to the CLI by itself when it finishes on its own", async () => {
            const page = loadPage("/__tripwire__/browser", "?autofinish=1");

            page.message({ kind: "ready", discovery: DISCOVERY });
            page.message({ kind: "runError", error: "frame crashed" });
            await settle();

            assert.includes(posted(page, "/api/result")[0].error, "frame crashed");
            assert.isTrue(page.state.completed);
            assert.includes(textOf(page.registry.logs), "frame crashed", "the page's own log still has it");
            assert.equal(loggedToCli(page, "frame crashed").length, 0, "the CLI reports the result, so it is not printed above that as well");
        });

        it("runs the frame's own code when it is the test frame", async () => {
            const page = loadPage("/__tripwire__/test-frame", "", { "data-runner-mode": "frame" });
            await settle();

            assert.equal(page.registry.testFrameContainer.kids.length, 0, "no frame inside the frame");
            assert.isTrue(page.parentPosts.length > 0, "it reports to the page above it");
        });

        it("reports ready without looking for tests when the test frame finishes on its own", async () => {
            const page = loadPage("/__tripwire__/test-frame", "?autofinish=1", { "data-runner-mode": "frame" });
            await settle();

            assert.deepEqual(page.parentPosts[0], { kind: "ready", discovery: { suites: [], tests: [] } });
        });
    });

    describe("worker target", () => {
        // Loads the worker page and lets it discover, so its run's Worker is the second one started
        async function workerRun(): Promise<{ page: IPage, run: any }> {
            const page = loadPage("/__tripwire__/worker");
            await settle();
            page.workers[0].onmessage({ data: { kind: "discovery", discovery: DISCOVERY } });
            await settle();

            return { page: page, run: page.workers[1] };
        }

        it("starts no run, when opened with ?hold=1, until Run is chosen", async () => {
            const page = loadPage("/__tripwire__/worker", "?hold=1");
            await settle();
            page.workers[0].onmessage({ data: { kind: "discovery", discovery: DISCOVERY } });
            await settle();

            assert.equal(page.status(), "Ready. Choose Run to start the tests.");
            assert.equal(page.workers.length, 1, "only the discovery's worker");
            assert.isFalse(page.state.running);

            page.registry.runBtn.click();
            await settle();
            assert.equal(page.workers.length, 2, "the run's worker");
            assert.isTrue(page.state.running);
        });

        it("neither holds nor notes a run while the page is hidden, as a worker's timers are not slowed", async () => {
            const page = loadPage("/__tripwire__/worker");
            page.document.visibilityState = "hidden";
            await settle();
            page.workers[0].onmessage({ data: { kind: "discovery", discovery: DISCOVERY } });
            await settle();

            const run = page.workers[1];
            assert.isOk(run, "its run started");
            assert.isTrue(page.state.running);
            setVisibility(page, "visible");
            setVisibility(page, "hidden");
            run.onmessage({ data: { summary: { total: 2, passed: 2 } } });
            await settle();

            assert.equal(page.workers.length, 2, "no run started again");
            assert.equal(hiddenNotes(page), 0);
        });

        it("asks the running worker to stop on Stop, and ends the worker once its run is over", async () => {
            const { page, run } = await workerRun();
            assert.isTrue(page.state.running);

            page.registry.runBtn.click();
            assert.deepEqual(run.posted[1], { kind: "stop" }, "the worker aborts the tests it has yet to start");
            assert.equal(page.status(), "Stopping run...");
            assert.isFalse(run.terminated, "it still sends the run's result");

            run.onmessage({ data: { summary: { total: 2, passed: 1 } } });
            await settle();
            assert.isTrue(run.terminated, "a Worker whose run is over is ended");
            assert.isNull(page.state.activeWorker);
            assert.equal(page.status(), "Run stopped: 1 passed" + AGAIN);
        });

        it("ends the running worker when the tests are reloaded, and nothing of its run reaches the next", async () => {
            const { page, run } = await workerRun();

            page.registry.reloadBtn.click();
            await settle();
            assert.isTrue(run.terminated, "the run in progress is ended at once");
            assert.equal(textOf(page.registry.logs).indexOf("Reloaded"), -1, "and finishes quietly");

            page.workers[2].onmessage({ data: { kind: "discovery", discovery: DISCOVERY } });
            await settle();
            const fresh = page.workers[3];
            assert.equal(page.state.activeWorker, fresh);
            assert.isTrue(page.state.running);
            assert.equal(page.status(), "Running tests in worker mode...");

            fresh.onmessage({ data: { summary: { total: 2, passed: 2 } } });
            await settle();
            assert.equal(page.status(), "Run complete: 2 passed" + AGAIN);
        });

        it("drops a run's result that arrives just as the tests are reloaded", async () => {
            const { page, run } = await workerRun();

            run.onmessage({ data: { summary: { total: 2, passed: 2 } } });
            page.registry.reloadBtn.click();
            await settle();

            assert.isNull(page.state.lastResult, "the reloaded page has no result yet");
            assert.isTrue(page.registry.runSummary.hidden, "nor a summary of the run it replaced");
            assert.equal(page.status(), "Discovering tests...");
        });

        it("ends a discovery the tests were reloaded during, and starts a single run", async () => {
            const page = loadPage("/__tripwire__/worker");
            await settle();
            const first = page.workers[0];

            page.registry.reloadBtn.click();
            await settle();
            assert.isTrue(first.terminated, "the replaced discovery's Worker is ended");
            assert.equal(page.workers.length, 2, "and its page load starts no run");

            first.onmessage({ data: { kind: "log", message: "from the replaced discovery" } });
            first.onmessage({ data: { kind: "discovery", discovery: DISCOVERY } });
            await settle();
            assert.equal(textOf(page.registry.logs).indexOf("from the replaced discovery"), -1);
            assert.equal(page.workers.length, 2);

            page.workers[1].onmessage({ data: { kind: "discovery", discovery: DISCOVERY } });
            await settle();
            assert.equal(page.workers.length, 3, "one run");
            assert.isNotNull(page.workers[2].posted[0].payload, "with the payload the reload fetched");
            assert.isTrue(page.state.running);
        });

        it("does nothing with a payload that arrives after the tests were reloaded", async () => {
            const page = loadPage("/__tripwire__/worker", "", {}, { holdPayload: true });
            await settle();

            page.registry.reloadBtn.click();
            await settle();
            assert.equal(page.payloadWaits.length, 2);

            page.payloadWaits[0]();
            await settle();
            assert.equal(page.workers.length, 0, "the replaced page load discovers nothing");
            assert.isNull(page.state.payload);

            page.payloadWaits[1]();
            await settle();
            assert.equal(page.workers.length, 1, "the reload's own discovery");
            assert.equal(page.status(), "Discovering tests...");
        });

        it("discovers the tests in a worker, then runs them in another", async () => {
            const page = loadPage("/__tripwire__/worker");
            await settle();

            const discover = page.workers[0];
            assert.equal(discover.url, "http://localhost:4321/api/worker-script");
            assert.equal(discover.posted[0].kind, "discover");
            discover.onmessage({ data: { kind: "log", level: "info", message: "discovering" } });
            discover.onmessage({ data: { kind: "other" } });
            discover.onmessage({ data: { kind: "discovery", discovery: DISCOVERY } });
            discover.onmessage({ data: { kind: "discovery", discovery: DISCOVERY } });
            await settle();
            assert.isTrue(discover.terminated);

            const run = page.workers[1];
            assert.deepEqual(run.posted[0].selection, { suiteTitle: "", testTitle: "" });
            assert.isFalse(run.posted[0].autoFinish);
            assert.equal(page.state.activeWorker, run);

            LIFECYCLE.filter(Boolean).forEach((evt) => run.onmessage({ data: evt }));
            run.onmessage({ data: { kind: "log", message: "from the worker" } });
            run.onmessage({ data: { summary: { total: 3, passed: 1, failed: 1, skipped: 1 } } });
            await settle();

            assert.includes(textOf(page.registry.results), "frame suite");
            assert.includes(textOf(page.registry.logs), "from the worker");
            assert.includes(textOf(page.registry.logs), "discovering");
            assert.equal(page.registry.appMeta.textContent, "Worker target · localhost:4321 · 2 tests");
            assert.isNull(page.state.activeWorker);
            assert.equal(page.status(), "Run complete: 1 passed, 1 failed, 1 skipped" + AGAIN);
        });

        it("fails the test a crashed worker never finished, and ends its suite", async () => {
            const { page, run } = await workerRun();
            run.onmessage({ data: { kind: "suiteStart", suiteParts: [ "worker suite" ] } });
            run.onmessage({ data: { kind: "testStart", suiteParts: [ "worker suite" ], testName: "passes" } });
            run.onmessage({ data: { kind: "testDone", suiteParts: [ "worker suite" ], testName: "passes", endStatus: "passed", durationMs: 1 } });
            run.onmessage({ data: { kind: "testStart", suiteParts: [ "worker suite" ], testName: "throws from a timer" } });

            run.onerror({ message: "Uncaught Error: from a timer" });
            await settle();

            const suite = page.state.suiteState["worker suite"];
            assert.equal(suite.chip.textContent, "failed", "not running 1/2, as it was left");
            assert.equal(page.state.testState["worker suite :: throws from a timer"].status, "failed");
            assert.equal(page.status(), "Run failed. See logs below.");
            assert.isFalse(page.state.running);
        });

        it("warns when discovery fails, and reports a worker that crashes", async () => {
            const page = loadPage("/__tripwire__/worker");
            await settle();

            page.workers[0].onmessage({ data: { kind: "discovery", error: "no such module" } });
            await settle();
            page.workers[1].onerror({ message: "worker crashed" });
            await settle();

            assert.includes(textOf(page.registry.logs), "Test discovery failed, the Scope picker will be empty: no such module");
            assert.includes(textOf(page.registry.logs), "worker crashed");
            assert.equal(page.status(), "Run failed. See logs below.");
        });

        it("carries on without discovery when its worker errors", async () => {
            const page = loadPage("/__tripwire__/worker");
            await settle();

            page.workers[0].onerror({});
            await settle();
            page.workers[1].onerror(null);
            await settle();

            assert.includes(textOf(page.registry.logs), "Test discovery failed, the Scope picker will be empty: Worker execution failed.");
            assert.includes(textOf(page.registry.logs), "Worker execution failed.");
        });

        it("reports that a worker cannot be started", async () => {
            const page = loadPage("/__tripwire__/worker", "", {});
            page.workerThrows = "workers are blocked";
            page.registry.reloadBtn.click();
            await settle();

            assert.includes(textOf(page.registry.logs), "Unable to discover tests: workers are blocked");
            assert.equal(page.status(), "Run failed. See logs below.");
        });

        it("reports a worker payload the server could not build, rather than wait for it forever", async () => {
            const page = loadPage("/__tripwire__/worker", "", {}, { payloadFails: true });
            await settle();

            assert.equal(page.status(), "Failed to load the tests. See logs below.");
            assert.includes(textOf(page.registry.logs), "The server could not build the worker payload (HTTP 500)");
            assert.equal(page.workers.length, 0, "no worker started for it");
        });

        it("sends a worker payload it could not load to the CLI when it finishes on its own", async () => {
            const page = loadPage("/__tripwire__/worker", "?autofinish=1", {}, { payloadFails: true });
            await settle();

            assert.includes(posted(page, "/api/result")[0].error, "HTTP 500");
            assert.isTrue(page.state.completed);
            assert.equal(loggedToCli(page, "HTTP 500").length, 0, "the CLI reports the result, so it is not printed above that as well");
        });

        it("sends a worker run that could not load its modules to the CLI once, as its result, when it finishes on its own", async () => {
            const page = loadPage("/__tripwire__/worker", "?autofinish=1");
            await settle();

            page.workers[0].onmessage({ data: { error: "Failed to load 1 worker module script(s): /spec.js" } });
            await settle();

            assert.includes(posted(page, "/api/result")[0].error, "Failed to load 1 worker module script(s): /spec.js");
            assert.isTrue(page.state.completed);
            assert.includes(textOf(page.registry.logs), "Failed to load 1 worker module script(s): /spec.js", "the page's own log still has it");
            assert.equal(loggedToCli(page, "worker module script").length, 0, "the CLI reports the result, so it is not printed above that as well");
        });

        it("skips discovery and the progress messages when it finishes on its own", async () => {
            const page = loadPage("/__tripwire__/worker", "?autofinish=1");
            await settle();

            const run = page.workers[0];
            assert.isTrue(run.posted[0].autoFinish);
            LIFECYCLE.filter(Boolean).forEach((evt) => run.onmessage({ data: evt }));
            run.onmessage({ data: { summary: { total: 2 } } });
            await settle();

            assert.equal(page.registry.results.kids.length, 0, "nothing drawn");
            assert.deepEqual(posted(page, "/api/result"), [ { summary: { total: 2 } } ]);
        });

        it("tells the CLI the run is alive each time its worker does, as the page cannot while it waits on the worker", async () => {
            const sent: string[] = [];
            g[SIGNAL_NAME] = (signal: string) => sent.push(signal);
            try {
                const page = loadPage("/__tripwire__/worker", "?autofinish=1");
                await settle();
                assert.isOk(page.state.activeWorker, "its run started");
                sent.length = 0;

                page.workers[0].onmessage({ data: { kind: SIGNAL_ALIVE } });
                page.workers[0].onmessage({ data: { kind: SIGNAL_ALIVE } });
                assert.deepEqual(sent, [ SIGNAL_ALIVE, SIGNAL_ALIVE ]);
                assert.equal(page.registry.results.kids.length, 0, "and no more than that");
            } finally {
                delete g[SIGNAL_NAME];
            }
        });
    });
});
