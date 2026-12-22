/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { gray, yellow } from "@nevware21/chromacon";
import { arrForEach, asString, isFunction, mathMin, scheduleTimeoutWith, strStartsWith, strSubstring } from "@nevware21/ts-utils";
import { _userError } from "../internal/userError";
import { RUNNING_NAME, SIGNAL_LEFT, SIGNAL_NAME } from "../shared/liveness";
import { runnerNow, runnerTimers } from "../shared/timers";

/** How often the time since the page's last signal is added up, in milliseconds. */
const _TICK = 250;

/** How long a page that stopped answering is given to say which test it was in. */
const _ASK_TIMEOUT = 2000;

/** How long what a page has logged is given to arrive, before a run that ended badly is reported. */
const _LOG_TIMEOUT = 300;

/** How long a browser is given to close, after a run that ended badly, before its process is ended. */
const _CLOSE_TIMEOUT = 15000;

/** Watches the page of one Puppeteer run. See {@link _watchPage}. */
export interface IPageWatch {
    /** Rejects, for the user to read, when the page can no longer give the run's result. Never resolves. */
    failed: Promise<never>;

    /** Starts counting the time since the page last gave a sign of life: once it has loaded. */
    start(): void;

    /** The run is over: what happens to the page from now on is no failure of it. */
    stop(): void;
}

function _wait(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
        scheduleTimeoutWith(runnerTimers, resolve, ms);
    });
}

/** Settles as `promise` does, or resolves with undefined once it has taken `ms`, or failed. */
function _within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
    return new Promise<T | undefined>((resolve) => {
        const timer = scheduleTimeoutWith(runnerTimers, () => {
            resolve(undefined);
        }, ms);

        function _done(value?: T) {
            timer.cancel();
            resolve(value);
        }

        promise.then(_done, () => {
            _done();
        });
    });
}

/**
 * Which test, or hook, a page that stopped answering was in. What it is running is ended first: Chrome does
 * that even in a thread that never gives itself back, which then answers.
 */
async function _askRunning(page: any, session: any): Promise<string> {
    const workers: any[] = isFunction(page.workers) ? page.workers() : [];
    const sessions = [ session ];
    arrForEach(workers, (worker) => {
        sessions.push(worker.client);
    });

    await Promise.all(sessions.map((entry) => entry && isFunction(entry.send) ? _within(entry.send("Runtime.terminateExecution"), _ASK_TIMEOUT) : undefined));

    const expression = "typeof " + RUNNING_NAME + " === 'function' ? " + RUNNING_NAME + "() : ''";
    const answers: any[] = await Promise.all((page.frames() as any[]).concat(workers).map((scope) => _within(scope.evaluate(expression), _ASK_TIMEOUT)));
    let running = "";
    arrForEach(answers, (answer) => {
        running = running || (answer ? asString(answer) : "");
    });

    return running;
}

/** Which test or hook a failure happened in, when that is known. */
function _whileRunning(running: string): string {
    return running ? ", while this was running: " + running : "";
}

/**
 * Watches the page of one Puppeteer run for what would otherwise leave the CLI waiting for a result that
 * never comes: code that never returns, a crash, a reload or a move to another page, and the page or the
 * browser closing. Nor is there anyone to answer a dialog it opens, which is dismissed.
 * @param browser - The puppeteer Browser.
 * @param page - The puppeteer Page, before it is sent to the runner's page.
 * @param timeout - How long the page may give no sign of life, in milliseconds, or 0 for no limit.
 */
export async function _watchPage(browser: any, page: any, timeout: number): Promise<IPageWatch> {
    let rejectFailed: (error: Error) => void;
    const failed = new Promise<never>((_resolve, reject) => {
        rejectFailed = reject;
    });

    failed.catch(() => {
        // Reported by whoever waits for the run
    });

    let over = false;
    let silence = 0;
    let session: any = null;

    function _fail(message: string, hints?: string[]) {
        if (!over) {
            over = true;
            rejectFailed(_userError(message, hints));
        }
    }

    /** As _fail, once what the page logged before it has had the time to arrive. */
    function _failSoon(message: string, hints?: string[]) {
        _wait(_LOG_TIMEOUT).then(() => {
            _fail(message, hints);
        });
    }

    let started = false;
    let isLeaving = false;
    let left = "";
    function _onLeft(running: string) {
        left = left || running;
        if (!isLeaving) {
            isLeaving = true;
            _wait(_LOG_TIMEOUT).then(() => {
                _fail("The tests' page was reloaded, or left for another" + _whileRunning(left), [
                    "The tests still to run went with it: replace what navigates (location.reload(), a form's submit(), a link's click()) in that test."
                ]);
            });
        }
    }

    function _onSignal(signal: string) {
        silence = 0;
        if (strStartsWith(signal, SIGNAL_LEFT)) {
            _onLeft(strSubstring(signal, SIGNAL_LEFT.length));
        }
    }

    async function _onSilence() {
        const running = await _askRunning(page, session);
        _failSoon("The tests gave no sign of life for " + (timeout / 1000) + " seconds" + _whileRunning(running), [
            "Code that never returns, such as an endless loop, keeps a test's own timeout from ending it.",
            "If it is only slow, raise --browser-no-activity-timeout (" + timeout + " ms), or set it to 0 for no limit."
        ]);
    }

    function _count(lastTick: number) {
        scheduleTimeoutWith(runnerTimers, () => {
            if (!over) {
                const now = runnerNow();

                // Never much more than a tick: the machine was asleep, or this process busy, for the rest
                silence += mathMin(now - lastTick, _TICK * 2);
                if (silence >= timeout) {
                    _onSilence();
                } else {
                    _count(now);
                }
            }
        }, _TICK).unref();
    }

    page.on("console", () => {
        silence = 0;
    });
    page.on("error", (error: any) => {
        _failSoon("The tests' page crashed: " + ((error && error.message) || error), [
            "Chrome most often ends a page that runs out of memory: look for what keeps growing in the tests that ran last."
        ]);
    });
    page.on("close", () => {
        _fail("The tests' page was closed before the run was over.");
    });
    page.on("dialog", (dialog: any) => {
        console.warn(yellow("The page opened a dialog, which nobody is there to answer: ") + dialog.type() + gray(" \"" + dialog.message() + "\" (dismissed)"));
        Promise.resolve(dialog.dismiss()).catch(() => {
            // The page it belonged to went with it
        });
    });
    browser.on("disconnected", () => {
        _fail("Chrome ended before the run was over.");
    });

    try {
        session = await (page.createCDPSession ? page.createCDPSession() : page.target().createCDPSession());
        session.on("Runtime.bindingCalled", (event: any) => {
            if (event.name === SIGNAL_NAME) {
                _onSignal(asString(event.payload));
            }
        });

        session.on("Page.frameNavigated", (event: any) => {
            // The whole tab, which the runner's page has to itself once loaded. The frame the tests are in says
            // so itself, with the test that was running.
            if (started && event.frame && !event.frame.parentId) {
                _onLeft("");
            }
        });
        await session.send("Page.enable");

        // Before the page loads: one whose tests never wait has no moment to take it later. And with the
        // domain enabled, or Chrome forgets it as the page moves to the process its own site is given.
        await session.send("Runtime.enable");
        await session.send("Runtime.addBinding", { name: SIGNAL_NAME });
    } catch (e) {
        // Not a Chrome, or a puppeteer, that has them: silence then tells nothing
        session = null;
    }

    return {
        failed: failed,
        start: () => {
            started = true;
            if (session && timeout > 0) {
                silence = 0;
                _count(runnerNow());
            }
        },
        stop: () => {
            over = true;
        }
    };
}

/**
 * Closes the browser of a run that ended badly. One whose page is stuck may never answer, so its process is
 * ended when it has not closed in time.
 */
export async function _closeFailedBrowser(browser: any): Promise<void> {
    const closed = await _within(Promise.resolve(browser.close()).then(() => true), _CLOSE_TIMEOUT);
    const child = !closed && isFunction(browser.process) ? browser.process() : null;
    if (child) {
        child.kill("SIGKILL");
    }
}
