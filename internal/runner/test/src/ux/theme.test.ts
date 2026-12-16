/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { assert } from "@nevware21/tripwire";
import { BROWSER_ZOOM_MAX, BROWSER_ZOOM_MIN } from "../../../src/shared/browserTheme";
import { runnerTimers } from "../../../src/shared/timers";
import {
    applyPageSetting, canZoom, fitLayout, readPageSetting, readRunSetting, readThemeChoice, readZoom, searchThemes, stepZoom, watchLayout, ZOOM_LEVELS
} from "../../../src/ux/browser/ui/theme";
import { stubElement, useStubDocument } from "../support/uxDom";

/**
 * The page's settings -- its theme, color vision and zoom: what each sets on the page's app shell,
 * what the page reads back from it, and the choice it sends the server to keep. `fetch` records what
 * is sent; `localStorage` throws if it is touched at all, as the page must never use it.
 */
// The timers as this file loaded: settle() and afterEach must still run when a test has replaced the
// global ones, or a failing test would leave every later one waiting on its stand-in
const _setTimeout = setTimeout;

describe("ux theme", () => {
    const g = globalThis as any;
    let restoreDocument: () => void;
    let doc: any;
    let shell: any;
    let sent: any[];
    let saved: { [name: string]: PropertyDescriptor | undefined };
    // The answers a test's fetch holds back. Each is given in afterEach, if the test did not: one left
    // unanswered keeps the page's one send at a time busy -- the module is shared -- for every later
    // test, whose sends would then never go
    let answers: Array<() => void>;
    // How often the page touched the browser's storage: never, even where it would catch the throw
    let storageTouches: number;

    // A fetch that answers each send only once the test calls its entry in `answers`
    function holdAnswers(): void {
        install("fetch", (url: string, init: any) => {
            sent.push({ url: url, method: init.method, body: JSON.parse(init.body).choices, init: init });
            return new Promise((resolve) => answers.push(() => resolve({ ok: true })));
        });
    }

    // The browser's storage as the page could reach it, which counts each touch and throws: installed as
    // the globals, and on every stand-in window a test installs
    let untouchableStorage: any;

    function install(name: string, value: any): void {
        if (!(name in saved)) {
            saved[name] = Object.getOwnPropertyDescriptor(g, name);
        }

        if (name === "window" && value && untouchableStorage) {
            value.localStorage = value.localStorage || untouchableStorage;
            value.sessionStorage = value.sessionStorage || untouchableStorage;
        }

        Object.defineProperty(g, name, { configurable: true, writable: true, value: value });
    }

    function useWindow(width: number, height: number): void {
        install("window", { innerWidth: width, innerHeight: height });
    }

    function zoomProperty(): string {
        return shell.style.getPropertyValue("--ui-zoom");
    }

    // Lets the answers to what was sent arrive, and the sends that wait on them go out
    function settle(): Promise<void> {
        return new Promise<void>((resolve) => _setTimeout(resolve, 0));
    }

    beforeEach(() => {
        shell = stubElement("appShell", "div");
        const installed = useStubDocument({ appShell: shell });
        doc = installed.document;
        restoreDocument = installed.restore;
        sent = [];
        saved = {};
        answers = [];
        install("fetch", (url: string, init: any) => {
            sent.push({ url: url, method: init.method, body: JSON.parse(init.body).choices });
            return Promise.resolve({ ok: true });
        });
        storageTouches = 0;
        const untouchable = () => {
            storageTouches++;
            throw new Error("the page must not use the browser's storage");
        };
        untouchableStorage = { getItem: untouchable, setItem: untouchable, removeItem: untouchable, clear: untouchable, key: untouchable };
        install("localStorage", untouchableStorage);
        install("sessionStorage", untouchableStorage);
        install("location", { href: "http://127.0.0.1:4100/__tripwire__/browser" });
    });

    afterEach(async () => {
        // Every send answered, and a choice still waiting to be sent goes to this test's stand-in
        // fetch, not the next test's
        for (let lp = 0; lp < 10 && answers.length; lp++) {
            answers.splice(0).forEach((answer) => answer());
            await settle();
        }
        await settle();
        restoreDocument();
        const touches = storageTouches;
        Object.keys(saved).forEach((name) => {
            if (saved[name]) {
                Object.defineProperty(g, name, saved[name] as PropertyDescriptor);
            } else {
                delete g[name];
            }
        });

        // After the globals are put back, so a failure here leaves none of the stand-ins behind
        assert.equal(touches, 0, "the page must not use the browser's storage");
    });

    describe("searchThemes", () => {
        it("finds the themes with every searched word in their name, id or keywords, in any order and ignoring case", () => {
            const names = (query: string) => searchThemes(query).map((theme) => theme.name);

            assert.deepEqual(names(""), [ "System", "Light", "Dark", "Low light" ], "nothing searched finds them all");
            assert.deepEqual(names("LIGHT"), [ "Light", "Low light" ]);
            assert.deepEqual(names("light low"), [ "Low light" ]);
            assert.deepEqual(names("dim"), [ "Low light" ], "by its id");
            assert.deepEqual(names("warm"), [ "Low light" ], "by a keyword");
            assert.deepEqual(names("sepia"), []);
        });
    });

    describe("reading the page", () => {
        it("reads each setting as the server drew it on the app shell", () => {
            shell.setAttribute("data-theme", "dim");
            shell.setAttribute("data-vision", "colorblind");
            shell.style.setProperty("--ui-zoom", "1.5");

            assert.deepEqual([ readPageSetting("theme"), readPageSetting("vision"), readPageSetting("zoom") ], [ "dim", "colorblind", "150" ]);
            assert.equal(readThemeChoice(), "dim");
            assert.equal(readZoom(), 150);
        });

        it("reads the page's own default where nothing is drawn, or what is drawn is not a value it takes", () => {
            assert.deepEqual([ readPageSetting("theme"), readPageSetting("vision"), readPageSetting("zoom") ], [ "system", "standard", "100" ]);

            shell.setAttribute("data-theme", "sepia");
            shell.setAttribute("data-vision", "mono");
            shell.style.setProperty("--ui-zoom", "9");
            assert.deepEqual([ readPageSetting("theme"), readPageSetting("vision"), readPageSetting("zoom") ], [ "system", "standard", "100" ]);
        });

        it("reads the run's own value of each from the app shell's data-default-* attributes", () => {
            shell.setAttribute("data-default-theme", "dark");
            shell.setAttribute("data-default-vision", "colorblind");
            shell.setAttribute("data-default-zoom", "133");
            assert.deepEqual([ readRunSetting("theme"), readRunSetting("vision"), readRunSetting("zoom") ], [ "dark", "colorblind", "133" ]);

            shell.setAttribute("data-default-theme", "sepia");
            assert.equal(readRunSetting("theme"), "system", "a value it does not know is no default");
        });

        it("reads defaults when there is no page", () => {
            restoreDocument();
            restoreDocument = () => undefined;

            assert.deepEqual([ readPageSetting("theme"), readRunSetting("zoom") ], [ "system", "100" ]);
        });
    });

    describe("applyPageSetting", () => {
        it("sets the theme, and whether it is dark, on the app shell, and sends the choice to keep", async () => {
            assert.isTrue(applyPageSetting("theme", "dim", true));
            assert.equal(shell.getAttribute("data-theme"), "dim");
            assert.equal(shell.getAttribute("data-scheme"), "dark");
            assert.deepEqual(sent, [ { url: "http://127.0.0.1:4100/api/ui-settings", method: "POST", body: { scheme: "dim" } } ], "to the server's api, whatever page it is");
            await settle();

            applyPageSetting("theme", "light", true);
            assert.equal(shell.getAttribute("data-scheme"), "light");
            await settle();

            applyPageSetting("theme", "system", true);
            assert.isFalse(shell.hasAttribute("data-theme"), "System follows the operating system, so sets neither");
            assert.isFalse(shell.hasAttribute("data-scheme"));
            assert.deepEqual(sent[2].body, { scheme: "system" }, "sent too: the server forgets it when it is the run's");
            assert.equal(readThemeChoice(), "system", "what the page shows is what it reads back");
        });

        it("sets color vision on the app shell", async () => {
            applyPageSetting("vision", "colorblind", true);
            assert.equal(shell.getAttribute("data-vision"), "colorblind");
            await settle();

            applyPageSetting("vision", "standard", true);
            assert.isFalse(shell.hasAttribute("data-vision"));
            assert.deepEqual(sent.map((post) => post.body), [ { vision: "colorblind" }, { vision: "standard" } ]);
        });

        it("sends one choice at a time, so the server keeps them in the order made, and of those made meanwhile only the last of each", async () => {
            holdAnswers();

            applyPageSetting("zoom", "110", true);
            applyPageSetting("zoom", "125", true);
            applyPageSetting("vision", "colorblind", true);
            applyPageSetting("zoom", "150", true);
            assert.deepEqual(sent.map((post) => post.body), [ { zoom: 110 } ], "one on its way, and the page already shows the last");
            assert.equal(zoomProperty(), "1.5");

            answers[0]();
            await settle();
            assert.deepEqual(sent.map((post) => post.body), [ { zoom: 110 }, { zoom: 150, vision: "colorblind" } ], "then all made meanwhile, as one, with the last zoom only");

            answers[1]();
            await settle();
            assert.equal(sent.length, 2, "and nothing more");

            applyPageSetting("theme", "dark", true);
            assert.equal(sent.length, 3, "the next choice is sent at once");
            answers[2]();
        });

        it("sends each choice so that it arrives even as the page goes, and gives up on one never answered", async () => {
            holdAnswers();
            applyPageSetting("zoom", "110", true);
            assert.isTrue(sent[0].init.keepalive, "kept alive past the page");
            assert.isObject(sent[0].init.signal, "and can be given up on");

            // A send unanswered for 10s is aborted: the next waiting is sent, rather than none ever again.
            // The runner's own timers stand in for the 10s, put back however the test ends.
            let timeout: (() => void) | null = null;
            const orgSet = runnerTimers[0];
            runnerTimers[0] = ((fn: () => void, ms: number) => {
                timeout = ms === 10000 ? fn : timeout;
                return -1;
            }) as any;
            try {
                install("fetch", (url: string, init: any) => {
                    sent.push({ url: url, body: JSON.parse(init.body).choices, init: init });
                    return new Promise((resolve, reject) => {
                        answers.push(() => resolve({ ok: true }));
                        init.signal.addEventListener("abort", () => reject(new Error("aborted")));
                    });
                });
                answers[0]();
                await settle();
                applyPageSetting("zoom", "125", true);
                applyPageSetting("zoom", "150", true);
                assert.equal(sent.length, 2, "one on its way, never answered");
                assert.isFunction(timeout);
                timeout();
                await settle();
                assert.deepEqual(sent.map((post) => post.body), [ { zoom: 110 }, { zoom: 125 }, { zoom: 150 } ], "the next sent once it was given up on");
            } finally {
                runnerTimers[0] = orgSet;
            }
        });

        it("keeps its own timers when a test replaces the global ones, as fake timers do", async () => {
            holdAnswers();
            // A stand-in that still works -- the test runner itself shares these globals -- and says
            // what was asked of it
            const asked: number[] = [];
            install("setTimeout", (fn: () => void, ms?: number) => {
                asked.push(ms);
                return _setTimeout(fn, ms);
            });

            applyPageSetting("zoom", "110", true);
            assert.equal(sent.length, 1);
            assert.equal(asked.indexOf(10000), -1, "the send's 10s limit is set on the timers the runner loaded with, not the global");
            answers[0]();
            await settle();
        });

        it("sends a choice still waiting for the one before it at once, as the page goes, rather than losing it", async () => {
            const listeners: { [type: string]: Array<() => void> } = {};
            install("window", { addEventListener: (type: string, fn: () => void) => (listeners[type] = listeners[type] || []).push(fn) });
            holdAnswers();

            applyPageSetting("zoom", "110", true);
            applyPageSetting("vision", "colorblind", true);
            applyPageSetting("zoom", "125", true);
            assert.equal(sent.length, 1);
            assert.equal((listeners.beforeunload || []).length, 1, "listened for once, before the next page is asked for");
            assert.equal((listeners.pagehide || []).length, 1, "and as the page is hidden, for a page left without beforeunload");

            listeners.beforeunload[0]();
            assert.deepEqual(sent.map((post) => post.body), [ { zoom: 110 }, { zoom: 125, vision: "colorblind" } ], "sent as the page goes");
            assert.isTrue(sent[1].init.keepalive);

            listeners.pagehide[0]();
            answers[0]();
            await settle();
            assert.equal(sent.length, 2, "and only once");
        });

        it("numbers its sends, under a name of this page's own, so the server keeps the latest of each part whatever order they arrive in", async () => {
            holdAnswers();
            applyPageSetting("zoom", "110", true);
            answers[0]();
            await settle();
            applyPageSetting("zoom", "125", true);

            const envelopes = sent.map((post) => JSON.parse(post.init.body));
            assert.deepEqual(envelopes.map((sent) => sent.choices), [ { zoom: 110 }, { zoom: 125 } ]);
            assert.isString(envelopes[0].page);
            assert.isTrue(envelopes[0].page.length >= 8, "a name no other page has: " + envelopes[0].page);
            assert.equal(envelopes[1].page, envelopes[0].page, "the same page, for both");
            assert.isTrue(envelopes[1].seq > envelopes[0].seq, "numbered in the order made");
        });

        it("sends nothing as the page goes when nothing is waiting, there is no fetch, or the send throws", async () => {
            const listeners: { [type: string]: Array<() => void> } = {};
            install("window", { addEventListener: (type: string, fn: () => void) => (listeners[type] = listeners[type] || []).push(fn) });
            holdAnswers();
            applyPageSetting("zoom", "110", true);
            listeners.beforeunload[0]();
            assert.equal(sent.length, 1, "nothing waiting: nothing more sent");

            applyPageSetting("zoom", "125", true);
            install("fetch", () => {
                throw new Error("offline");
            });
            listeners.beforeunload[0]();
            assert.equal(sent.length, 1, "a send that throws is let go, as the page goes");

            applyPageSetting("zoom", "150", true);
            install("fetch", undefined);
            listeners.pagehide[0]();
            answers[0]();
            await settle();
            assert.equal(sent.length, 1, "and none without a fetch to send it with");
        });

        it("still sends, with no limit on how long, where there is no AbortController", async () => {
            install("AbortController", undefined);
            holdAnswers();
            applyPageSetting("zoom", "110", true);

            assert.equal(sent.length, 1);
            assert.isUndefined(sent[0].init.signal);
            answers[0]();
            await settle();
        });

        it("carries on sending after one the server did not answer", async () => {
            install("fetch", (url: string, init: any) => {
                sent.push({ url: url, method: init.method, body: JSON.parse(init.body).choices });
                return Promise.reject(new Error("offline"));
            });

            applyPageSetting("zoom", "110", true);
            applyPageSetting("zoom", "125", true);
            await settle();
            assert.deepEqual(sent.map((post) => post.body), [ { zoom: 110 }, { zoom: 125 } ]);
        });

        it("sets the zoom as the app shell's own --ui-zoom, and sends it as a number", () => {
            applyPageSetting("zoom", "125", true);
            assert.equal(zoomProperty(), "1.25");
            assert.equal(readZoom(), 125);
            assert.deepEqual(sent[0].body, { zoom: 125 });

            applyPageSetting("zoom", "100", false);
            assert.equal(zoomProperty(), "", "100% needs nothing set");
            assert.equal(sent.length, 1, "nothing sent unless asked to keep it");
        });

        it("takes only values the setting has: a theme it knows, a whole percentage from the smallest zoom to the largest", () => {
            assert.deepEqual([ ZOOM_LEVELS[0], ZOOM_LEVELS[ZOOM_LEVELS.length - 1] ], [ BROWSER_ZOOM_MIN, BROWSER_ZOOM_MAX ], "the same range as --browser-theme");
            [ "50", "133", "300" ].forEach((value) => {
                assert.isTrue(applyPageSetting("zoom", value, false), value);
            });

            [ "49", "301", "12.5", "125%", "", "abc" ].forEach((value) => {
                assert.isFalse(applyPageSetting("zoom", value, true), value);
            });
            assert.isFalse(applyPageSetting("theme", "sepia", true));
            assert.isFalse(applyPageSetting("vision", "mono", true));

            assert.equal(zoomProperty(), "3");
            assert.isFalse(shell.hasAttribute("data-theme"));
            assert.deepEqual(sent, [], "and sends nothing it would not take");
        });

        it("never touches the body, the root or the browser's storage, which a test's own content shares", () => {
            applyPageSetting("theme", "dark", true);
            applyPageSetting("vision", "colorblind", true);
            applyPageSetting("zoom", "150", true);

            assert.deepEqual(doc.body.attrs, {});
            assert.deepEqual(doc.documentElement.attrs, {});
            assert.equal(doc.body.style.getPropertyValue("--ui-zoom"), "");
        });

        it("still applies a choice the server cannot be reached to keep, and one made with no page", async () => {
            install("fetch", () => Promise.reject(new Error("offline")));
            applyPageSetting("theme", "dark", true);
            assert.equal(shell.getAttribute("data-theme"), "dark");
            await settle();

            // The 10s timer that would give up on each send, through the runner's own timers: none is
            // left waiting for a send that never went
            const waiting: any[] = [];
            const orgSet = runnerTimers[0];
            const orgClear = runnerTimers[1];
            runnerTimers[0] = ((fn: () => void, ms: number) => {
                const id = { ms: ms };
                if (ms === 10000) {
                    waiting.push(id);
                }

                return id;
            }) as any;
            runnerTimers[1] = ((id: any) => {
                const at = waiting.indexOf(id);
                if (at !== -1) {
                    waiting.splice(at, 1);
                }
            }) as any;
            try {
                let calls = 0;
                install("fetch", () => {
                    calls++;
                    throw new Error("blocked");
                });
                applyPageSetting("theme", "light", true);
                assert.equal(shell.getAttribute("data-theme"), "light");
                applyPageSetting("theme", "dark", true);
                assert.equal(calls, 2, "a fetch that throws is no send still on its way");
                assert.equal(waiting.length, 0, "nor a timer left to give up on it");
            } finally {
                runnerTimers[0] = orgSet;
                runnerTimers[1] = orgClear;
            }

            delete g.fetch;
            applyPageSetting("theme", "dim", true);
            assert.equal(shell.getAttribute("data-theme"), "dim");

            restoreDocument();
            restoreDocument = () => undefined;
            assert.isTrue(applyPageSetting("theme", "dark", false));
        });
    });

    describe("stepZoom", () => {
        it("steps between the zoom levels, from a zoom between two of them to the next, and stops at either end", () => {
            assert.equal(stepZoom(100, 1), 110);
            assert.equal(stepZoom(100, -1), 90);
            assert.equal(stepZoom(133, 1), 150);
            assert.equal(stepZoom(133, -1), 125);
            assert.equal(stepZoom(300, 1), 300);
            assert.equal(stepZoom(50, -1), 50);
        });
    });

    describe("fitLayout", () => {
        function layout(): string[] {
            return [ "layout-narrow", "layout-short" ].filter((cls) => shell.classList.contains(cls));
        }

        it("takes the compact layout, on the app shell, while the window is small for the page at its zoom", () => {
            useWindow(1200, 720);
            fitLayout();
            assert.deepEqual(layout(), [], "a desktop window at 100%");

            applyPageSetting("zoom", "125", false);
            assert.deepEqual(layout(), [], "960 by 576 of the page's pixels");

            applyPageSetting("zoom", "200", false);
            assert.deepEqual(layout(), [ "layout-narrow", "layout-short" ], "600 by 360: a zoom fits the layout straight away");

            applyPageSetting("zoom", "100", false);
            useWindow(390, 760);
            fitLayout();
            assert.deepEqual(layout(), [ "layout-narrow" ], "a phone at 100%");

            useWindow(1200, 480);
            fitLayout();
            assert.deepEqual(layout(), [ "layout-short" ], "a short window");
            assert.isFalse(doc.body.classList.contains("layout-short"), "never on the body");
        });

        it("takes the zoom as 100% in a browser that cannot zoom, as the stylesheet does", () => {
            assert.isTrue(canZoom(), "with no CSS to ask, as here, it can");
            install("CSS", { supports: (property: string, value: string) => !(property === "zoom" && value === "1") });
            assert.isFalse(canZoom());

            useWindow(1200, 720);
            applyPageSetting("zoom", "200", false);
            assert.deepEqual(layout(), [], "the window holds the whole page, which is shown at 100%");

            install("CSS", { supports: () => true });
            fitLayout();
            assert.deepEqual(layout(), [ "layout-narrow", "layout-short" ]);
        });

        it("keeps what focus or find scrolls to clear of the toolbar while it stays at the top, at any zoom", () => {
            const toolbar = stubElement("toolbar", "div");
            toolbar.classList.add("toolbar");
            toolbar.getBoundingClientRect = () => ({ top: 0, height: 151 });
            shell.appendChild(toolbar);

            useWindow(1200, 900);
            fitLayout();
            assert.equal(shell.style.scrollPaddingTop, "151px", "the toolbar's height");

            applyPageSetting("zoom", "150", false);
            assert.equal(shell.style.scrollPaddingTop, "101px", "in the shell's own pixels, which its zoom scales back to the toolbar's");

            useWindow(390, 760);
            fitLayout();
            assert.equal(shell.style.scrollPaddingTop, "", "none where the toolbar scrolls away with the rest");
        });

        it("fits the layout as the window changes size, and as the toolbar does", () => {
            const toolbar = stubElement("toolbar", "div");
            toolbar.classList.add("toolbar");
            let height = 100;
            toolbar.getBoundingClientRect = () => ({ top: 0, height: height });
            shell.appendChild(toolbar);

            const listeners: { [type: string]: () => void } = {};
            const observed: any[] = [];
            let onResize: (() => void) | null = null;
            install("window", {
                innerWidth: 1200,
                innerHeight: 720,
                addEventListener: (type: string, fn: () => void) => {
                    listeners[type] = fn;
                },
                ResizeObserver: function(this: any, fn: () => void) {
                    onResize = fn;
                    this.observe = (target: any) => observed.push(target);
                }
            });

            watchLayout();
            assert.deepEqual(observed, [ toolbar ], "the toolbar watched");

            height = 140;
            onResize();
            assert.equal(shell.style.scrollPaddingTop, "140px", "its new height kept clear");

            g.window.innerWidth = 390;
            listeners.resize();
            assert.isTrue(shell.classList.contains("layout-narrow"), "and the window followed");
        });

        it("does nothing without a window or a page", () => {
            install("window", undefined);
            fitLayout();
            assert.deepEqual(layout(), []);

            useWindow(300, 300);
            restoreDocument();
            restoreDocument = () => undefined;
            fitLayout();
        });
    });
});
