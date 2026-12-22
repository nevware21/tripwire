/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { EventEmitter } from "events";
import { replaceAnsi } from "@nevware21/chromacon";
import { assert } from "@nevware21/tripwire";
import { _closeFailedBrowser, _watchPage, IPageWatch } from "../../../src/execute/pageWatch";
import { _isUserError, _userErrorHints } from "../../../src/internal/userError";
import { SIGNAL_ALIVE, SIGNAL_LEFT, SIGNAL_NAME } from "../../../src/shared/liveness";
import { runnerTimers } from "../../../src/shared/timers";

/** A page as puppeteer gives one, whose frames and workers answer with `running` once they are free to. */
class FakePage extends EventEmitter {
    public session = new EventEmitter() as any;
    public sent: string[] = [];
    public running: { frame: any, worker: any } = { frame: "", worker: "" };

    constructor() {
        super();
        this.session.send = (method: string) => {
            this.sent.push(method);

            return Promise.resolve();
        };
    }

    createCDPSession(): Promise<any> {
        return Promise.resolve(this.session);
    }

    frames(): any[] {
        return [ { evaluate: () => Promise.resolve("") }, { evaluate: () => Promise.reject(new Error("gone")) }, { evaluate: () => Promise.resolve(this.running.frame) } ];
    }

    workers(): any[] {
        return [ { client: { send: (method: string) => {
            this.sent.push("worker " + method);

            return Promise.resolve();
        } }, evaluate: () => Promise.resolve(this.running.worker) } ];
    }

    signal(payload: string, name: string = SIGNAL_NAME): void {
        this.session.emit("Runtime.bindingCalled", { name: name, payload: payload });
    }
}

function wait(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
    });
}

/**
 * A page whose tests can never report -- stuck, crashed, or gone to another address -- ends a Puppeteer run
 * with the reason, where the run would otherwise wait for good.
 */
describe("execute page watch", function () {
    this.timeout(20000);

    let browser: EventEmitter;
    let page: FakePage;
    let watch: IPageWatch;

    /** What the watch fails with within `ms`, or null. */
    async function failure(ms: number): Promise<any> {
        return Promise.race([ watch.failed.catch((e) => e), wait(ms).then((): any => null) ]);
    }

    async function watchFor(timeout: number): Promise<void> {
        watch = await _watchPage(browser, page, timeout);
    }

    beforeEach(() => {
        browser = new EventEmitter();
        page = new FakePage();
    });

    afterEach(() => {
        watch && watch.stop();
        watch = null;
    });

    it("adds the page's signal before the page loads, with its domain enabled", async () => {
        await watchFor(0);

        assert.deepEqual(page.sent, [ "Page.enable", "Runtime.enable", "Runtime.addBinding" ]);
    });

    it("fails a page that gives no sign of life for the time it is given, naming the test it is in", async () => {
        page.running.frame = "suite > never returns";
        await watchFor(500);
        watch.start();

        const error = await failure(8000);

        assert.isTrue(_isUserError(error));
        assert.equal(error.message, "The tests gave no sign of life for 0.5 seconds, while this was running: suite > never returns");
        assert.includes(_userErrorHints(error).join("\n"), "--browser-no-activity-timeout (500 ms)");
        assert.isTrue(page.sent.indexOf("Runtime.terminateExecution") !== -1, "what is running is ended, so that the page can answer");
        assert.isTrue(page.sent.indexOf("worker Runtime.terminateExecution") !== -1);
    });

    it("names the test a worker is in, and none when no thread can say", async () => {
        page.running.worker = "suite > in the worker";
        await watchFor(250);
        watch.start();
        assert.includes((await failure(8000)).message, "while this was running: suite > in the worker");

        page = new FakePage();
        await watchFor(250);
        watch.start();
        assert.equal((await failure(8000)).message, "The tests gave no sign of life for 0.25 seconds");
    });

    it("counts a signal, or anything the page logs, as a sign of life", async () => {
        await watchFor(700);
        watch.start();

        for (let lp = 0; lp < 4; lp++) {
            await wait(300);
            lp % 2 ? page.signal(SIGNAL_ALIVE) : page.emit("console", {});
        }

        assert.isNull(await failure(1));
    });

    it("takes no notice of another binding's calls", async () => {
        await watchFor(500);
        watch.start();

        for (let lp = 0; lp < 3; lp++) {
            await wait(200);
            page.signal(SIGNAL_ALIVE, "someOtherBinding");
        }

        assert.isObject(await failure(8000));
    });

    it("sets no limit for 0, nor before the page has loaded, nor once the run is over", async () => {
        await watchFor(0);
        watch.start();
        assert.isNull(await failure(700));

        await watchFor(250);
        assert.isNull(await failure(700), "not started");

        await watchFor(250);
        watch.start();
        watch.stop();
        assert.isNull(await failure(700), "stopped");
    });

    it("fails a run whose page is reloaded or left, naming the test that did it", async () => {
        await watchFor(0);
        watch.start();

        page.signal(SIGNAL_LEFT + "suite > follows a link");
        page.signal(SIGNAL_LEFT + "suite > another");
        const error = await failure(5000);

        assert.isTrue(_isUserError(error));
        assert.equal(error.message, "The tests' page was reloaded, or left for another, while this was running: suite > follows a link");
        assert.includes(_userErrorHints(error)[0], "location.reload()");
    });

    it("fails a run whose whole tab goes to another address, but not for a frame of it, or as it first loads", async () => {
        await watchFor(0);
        page.session.emit("Page.frameNavigated", { frame: { id: "top" } });
        watch.start();
        page.session.emit("Page.frameNavigated", { frame: { id: "inner", parentId: "top" } });
        page.session.emit("Page.frameNavigated", {});
        assert.isNull(await failure(600));

        page.session.emit("Page.frameNavigated", { frame: { id: "top" } });
        page.signal(SIGNAL_LEFT + "suite > leaves");
        assert.equal((await failure(5000)).message, "The tests' page was reloaded, or left for another, while this was running: suite > leaves", "named by the signal that came after it");
    });

    it("fails a run whose page crashed or closed, or whose browser ended", async () => {
        await watchFor(0);
        page.emit("error", new Error("Page crashed!"));
        const crash = await failure(5000);
        assert.equal(crash.message, "The tests' page crashed: Page crashed!");
        assert.includes(_userErrorHints(crash)[0], "runs out of memory");

        await watchFor(0);
        page.emit("error", "in words alone");
        assert.equal((await failure(5000)).message, "The tests' page crashed: in words alone");

        await watchFor(0);
        page.emit("close");
        browser.emit("disconnected");
        assert.equal((await failure(5000)).message, "The tests' page was closed before the run was over.", "the first reason is the one");

        await watchFor(0);
        browser.emit("disconnected");
        assert.equal((await failure(5000)).message, "Chrome ended before the run was over.");

        await watchFor(0);
        watch.stop();
        page.emit("close");
        browser.emit("disconnected");
        assert.isNull(await failure(50), "as they are at the end of a run");
    });

    it("dismisses a dialog, and says so", async () => {
        const warnings: string[] = [];
        const orgWarn = console.warn;
        let dismissed = 0;
        console.warn = (...args: any[]) => {
            warnings.push(replaceAnsi(args.join(" "), ""));
        };

        try {
            await watchFor(0);
            page.emit("dialog", {
                type: () => "confirm",
                message: () => "Delete it?",
                dismiss: () => {
                    dismissed++;

                    return dismissed === 1 ? Promise.resolve() : Promise.reject(new Error("its page is gone"));
                }
            });
            page.emit("dialog", { type: () => "alert", message: () => "Done", dismiss: () => Promise.reject(new Error("its page is gone")) });
        } finally {
            console.warn = orgWarn;
        }

        assert.equal(dismissed, 1);
        assert.deepEqual(warnings, [
            "The page opened a dialog, which nobody is there to answer: confirm \"Delete it?\" (dismissed)",
            "The page opened a dialog, which nobody is there to answer: alert \"Done\" (dismissed)"
        ]);
        assert.isNull(await failure(50));
    });

    it("sets no limit where there is no session to have signals by, and asks the page's target for one", async () => {
        page.createCDPSession = () => Promise.reject(new Error("not supported"));
        await watchFor(250);
        watch.start();
        assert.isNull(await failure(700));

        const older = new FakePage() as any;
        const session = older.session;
        older.createCDPSession = undefined;
        older.target = () => ({ createCDPSession: () => Promise.resolve(session) });
        page = older;
        await watchFor(0);
        assert.equal(older.sent.length, 3);
    });

    describe("_closeFailedBrowser", () => {
        it("ends the process of a browser that does not close", async () => {
            const orgSetTimeout = runnerTimers[0];
            const signals: string[] = [];
            const child = { kill: (signal: string) => signals.push(signal) };

            await _closeFailedBrowser({ close: () => Promise.resolve(), process: () => child });
            assert.deepEqual(signals, [], "one that closed needs no more");

            // The wait for it, cut short
            runnerTimers[0] = ((fn: () => void) => setTimeout(fn, 1)) as any;
            try {
                await _closeFailedBrowser({ close: () => new Promise(() => {}), process: () => child });
                await _closeFailedBrowser({ close: () => Promise.reject(new Error("connection closed")), process: () => child });
                await _closeFailedBrowser({ close: () => new Promise(() => {}) });
            } finally {
                runnerTimers[0] = orgSetTimeout;
            }

            assert.deepEqual(signals, [ "SIGKILL", "SIGKILL" ]);
        });
    });
});
