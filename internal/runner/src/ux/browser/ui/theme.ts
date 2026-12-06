/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import {
    arrEvery, arrFilter, asString, mathCeil, mathRandom, mathRound, scheduleTimeoutWith, strIndexOf, strLower, strSplit, strSubstring
} from "@nevware21/ts-utils";
import {
    BROWSER_NARROW_WIDTH, BROWSER_SHORT_HEIGHT, BROWSER_THEMES, BROWSER_ZOOM_MAX, BROWSER_ZOOM_MIN, findBrowserTheme, IBrowserThemeInfo
} from "../../../shared/browserTheme";
import { runnerTimers } from "../../../shared/timers";
import { resolveUrl } from "./utils";

/**
 * How the page looks, from the three settings in its Appearance panel (see appearance.ts), all of
 * them set on the page's app shell (#appShell) -- never on the body or the root, which a test's own
 * content may share:
 *
 *  - the theme, as `data-theme` and, beside it, `data-scheme` (dark or light): "System" sets
 *    neither, and follows the operating system's light or dark setting (the stylesheets'
 *    `prefers-color-scheme` rules), while every other theme in BROWSER_THEMES overrides it;
 *  - color vision: "Color-blind safe" shows passed and failed in blue and orange, as `data-vision`;
 *  - the zoom, a percentage, as the shell's own `--ui-zoom`, which only the shell follows, so it
 *    never needs the browser's zoom and never scales a test's own frame or content.
 *
 * The server draws the page in the run's --browser-theme with the project's Appearance choices
 * over it, so the shell's attributes are always what the page shows, and are what this reads. A
 * change made in the panel is applied to them at once and sent to the server (api/ui-settings),
 * which keeps it for the project's next runs -- never the browser's storage, which the tests in the
 * page's frame share, and which a new port each run would empty anyway.
 */

/** The page's settings, by name. */
export type PageSettingName = "theme" | "vision" | "zoom";

/** The steps the zoom's - and + move between; the run's --browser-theme can set any whole percentage between the ends. */
export const ZOOM_LEVELS = [ 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300 ];

const _ZOOM_PROPERTY = "--ui-zoom";

interface IPageSetting {
    // The part of the run's theme it is, as the server's api/ui-settings names it
    part: string;
    // The app shell attribute carrying the run's value
    defaultAttr: string;
    // The value that needs nothing set on the page: its own default
    none: string;
    isValue: (value: string) => boolean;
    // What the page is drawn in now
    read: (shell: any) => string | null;
    apply: (shell: any, value: string) => void;
}

function _isZoom(value: string): boolean {
    return /^\d+$/.test(value) && +value >= BROWSER_ZOOM_MIN && +value <= BROWSER_ZOOM_MAX;
}

const _SETTINGS: { [name: string]: IPageSetting } = {
    theme: {
        part: "scheme", defaultAttr: "data-default-theme", none: "system",
        isValue: function(value) {
            return !!findBrowserTheme(value);
        },
        read: function(shell) {
            return shell.getAttribute("data-theme") || "system";
        },
        apply: function(shell, value) {
            var info = findBrowserTheme(value);
            if (!info || info.id === "system") {
                shell.removeAttribute("data-theme");
                shell.removeAttribute("data-scheme");
            } else {
                shell.setAttribute("data-theme", info.id);
                shell.setAttribute("data-scheme", info.dark ? "dark" : "light");
            }
        }
    },
    vision: {
        part: "vision", defaultAttr: "data-default-vision", none: "standard",
        isValue: function(value) {
            return value === "standard" || value === "colorblind";
        },
        read: function(shell) {
            return shell.getAttribute("data-vision") || "standard";
        },
        apply: function(shell, value) {
            if (value === "standard") {
                shell.removeAttribute("data-vision");
            } else {
                shell.setAttribute("data-vision", value);
            }
        }
    },
    zoom: {
        part: "zoom", defaultAttr: "data-default-zoom", none: "100",
        isValue: _isZoom,
        read: function(shell) {
            var scale = parseFloat(shell.style && shell.style.getPropertyValue ? shell.style.getPropertyValue(_ZOOM_PROPERTY) : "");
            return scale ? asString(mathRound(scale * 100)) : "100";
        },
        apply: function(shell, value) {
            if (shell.style) {
                if (value === "100") {
                    shell.style.removeProperty(_ZOOM_PROPERTY);
                } else {
                    shell.style.setProperty(_ZOOM_PROPERTY, asString(+value / 100));
                }
            }

            fitLayout();
        }
    }
};

/** The page's app shell, which every setting is set on. */
function _shell(): any {
    return typeof document !== "undefined" && document ? document.getElementById("appShell") : null;
}

function _isValue(setting: IPageSetting, value: any): value is string {
    return typeof value === "string" && setting.isValue(value);
}

/**
 * The themes a search for `query` finds: those with every one of its words, in any order, somewhere
 * in their name, id or keywords -- ignoring case -- in the order BROWSER_THEMES lists them.
 */
export function searchThemes(query: string): IBrowserThemeInfo[] {
    var terms = arrFilter(strSplit(strLower(asString(query || "")), /\s+/), function(term) {
        return !!term;
    });

    return arrFilter(BROWSER_THEMES, function(theme) {
        var text = strLower(theme.name + " " + theme.id + " " + (theme.keywords || ""));
        return arrEvery(terms, function(term) {
            return strIndexOf(text, term) !== -1;
        });
    });
}

/** What the run set a setting to, or the page's own default when it set nothing. */
export function readRunSetting(name: PageSettingName): string {
    var setting = _SETTINGS[name];
    var shell = _shell();
    var value = shell ? shell.getAttribute(setting.defaultAttr) : null;

    return _isValue(setting, value) ? value : setting.none;
}

/** What the page is drawn in now, for a setting: as the server drew it, or as the panel last set it. */
export function readPageSetting(name: PageSettingName): string {
    var setting = _SETTINGS[name];
    var shell = _shell();
    var value = shell ? setting.read(shell) : null;

    return _isValue(setting, value) ? value : setting.none;
}

/** The theme's current value, an id from BROWSER_THEMES (see {@link readPageSetting}). */
export function readThemeChoice(): string {
    return readPageSetting("theme");
}

/** The zoom's current value, as a percentage (see {@link readPageSetting}). */
export function readZoom(): number {
    return +readPageSetting("zoom");
}

// The choices made since the last one was sent, by part, and whether a send has yet to be answered.
// One is sent at a time, so the server keeps them in the order they were made -- two sent together
// can arrive the other way round -- and of the changes made while one is on its way, only the last
// of each part is sent.
var _unsent: { [part: string]: any } | null = null;
var _sending = false;
// The window a choice still waiting is sent from as the page goes (one per page; a test has several)
var _leaveWindow: any = null;

// How long a send may go unanswered before the next is sent anyway, rather than the page keeping no
// choice again until it is reloaded
const _SEND_TIMEOUT_MS = 10000;

// This page's own name for its sends, and the number of the last. The server keeps a part only from a
// send numbered after the last that set it from this page (see uiSettings.ts), so a send that arrives
// after a later one -- the one sent as the page goes, alongside one still on its way, or one given up on
// that reached the server after all -- changes nothing the later one set.
const _PAGE_ID = strSubstring(mathRandom().toString(36), 2, 12) + strSubstring(mathRandom().toString(36), 2, 12);
var _lastSeq = 0;

/** Sends a choice to the server to keep for the project's next runs; a page it cannot reach still shows it. */
function _keep(setting: IPageSetting, value: string): void {
    _unsent = _unsent || {};
    _unsent[setting.part] = setting.part === "zoom" ? +value : value;
    var win: any = typeof window !== "undefined" ? window : null;
    if (win && win.addEventListener && _leaveWindow !== win) {
        // Leaving the page -- a reload, or a switch of target -- while a choice waits for the one before
        // it to be answered: it is sent at once rather than lost. On beforeunload, which comes before
        // the browser asks for the next page, so the server draws that page in it; pagehide is for
        // a page left without one.
        _leaveWindow = win;
        win.addEventListener("beforeunload", _sendOnLeaving);
        win.addEventListener("pagehide", _sendOnLeaving);
    }

    if (!_sending) {
        _sendUnsent();
    }
}

/** Sends what is waiting at once, as the page goes, alongside any send still on its way. */
function _sendOnLeaving(): void {
    var body = _unsent;
    _unsent = null;
    if (body && typeof fetch === "function") {
        try {
            _post(body);
        } catch (e) {
            // Not kept, as the page goes
        }
    }
}

/** Posts `body` to the server, resolving -- answered or not -- once it is done with or has timed out. */
function _post(body: { [part: string]: any }): Promise<any> {
    var Ctrl: any = typeof AbortController === "function" ? AbortController : null;
    var ctrl = Ctrl ? new Ctrl() : null;
    var timer = ctrl ? scheduleTimeoutWith(runnerTimers, function() {
        ctrl.abort();
    }, _SEND_TIMEOUT_MS) : null;

    function done() {
        if (timer) {
            timer.cancel();
        }
    }

    var sent: Promise<any>;
    try {
        // keepalive: a send the page is leaving behind still arrives
        sent = fetch(resolveUrl("/api/ui-settings"), {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ page: _PAGE_ID, seq: ++_lastSeq, choices: body }),
            keepalive: true,
            signal: ctrl ? ctrl.signal : undefined
        });
    } catch (e) {
        // Not sent at all: nothing to give up on
        done();
        throw e;
    }

    return sent.then(done, done);
}

function _sendUnsent(): void {
    var body = _unsent;
    _unsent = null;
    if (!body || typeof fetch !== "function") {
        return;
    }

    function next() {
        _sending = false;
        _sendUnsent();
    }

    _sending = true;
    try {
        _post(body).then(next, next);
    } catch (e) {
        // Not kept: the page still shows it until it is reloaded
        next();
    }
}

/**
 * Applies `value` to the page and, when `save` is set, sends it to the server to keep for the
 * project's next runs (where choosing what the run sets forgets the choice). Returns false, and
 * changes nothing, for a value the setting does not take.
 */
export function applyPageSetting(name: PageSettingName, value: string, save: boolean): boolean {
    var setting = _SETTINGS[name];
    if (!_isValue(setting, value)) {
        return false;
    }

    var shell = _shell();
    if (shell) {
        setting.apply(shell, value);
    }

    if (save) {
        _keep(setting, value);
    }

    return true;
}

/**
 * The zoom one step in `direction` (1 in, -1 out) from `zoom` among {@link ZOOM_LEVELS} -- from a
 * zoom between two steps, the next one that way -- or `zoom` itself at either end.
 */
export function stepZoom(zoom: number, direction: number): number {
    if (direction > 0) {
        for (var lp = 0; lp < ZOOM_LEVELS.length; lp++) {
            if (ZOOM_LEVELS[lp] > zoom) {
                return ZOOM_LEVELS[lp];
            }
        }
    } else {
        for (var idx = ZOOM_LEVELS.length - 1; idx >= 0; idx--) {
            if (ZOOM_LEVELS[idx] < zoom) {
                return ZOOM_LEVELS[idx];
            }
        }
    }

    return zoom;
}

/**
 * Whether the browser scales an element by CSS `zoom`. One that does not (Firefox before 126) shows
 * the page at 100% whatever its zoom, and base.css does not offer the panel's Zoom there.
 */
export function canZoom(): boolean {
    var css: any = typeof CSS !== "undefined" ? CSS : null;

    return !css || typeof css.supports !== "function" || !!css.supports("zoom", "1");
}

/**
 * Puts the page in its compact layout while the window is small for it at its zoom: the app shell's
 * `layout-narrow` at or below BROWSER_NARROW_WIDTH, and `layout-short` at or below
 * BROWSER_SHORT_HEIGHT, of the page's own pixels. runner.html does the same before the page first
 * paints; this keeps it right as the window or the zoom changes.
 */
export function fitLayout(): void {
    var shell = _shell();
    var win: any = typeof window !== "undefined" ? window : null;
    if (!shell || !win || !shell.classList) {
        return;
    }

    var scale = canZoom() ? +readPageSetting("zoom") / 100 : 1;
    shell.classList.toggle("layout-narrow", win.innerWidth / scale <= BROWSER_NARROW_WIDTH);
    shell.classList.toggle("layout-short", win.innerHeight / scale <= BROWSER_SHORT_HEIGHT);
    _fitScrollPadding(shell, scale);
}

/**
 * Keeps what the shell scrolls into view -- the row focus moves to, a match find-in-page shows --
 * clear of the toolbar while it stays at the top (base.css), rather than under it. In the compact
 * layout it scrolls away with the rest, and nothing is kept clear.
 */
function _fitScrollPadding(shell: any, scale: number): void {
    var toolbar = shell.querySelector ? shell.querySelector(".toolbar") : null;
    var pinned = !!toolbar && !!toolbar.getBoundingClientRect && !shell.classList.contains("layout-short") && !shell.classList.contains("layout-narrow");
    if (shell.style) {
        // The toolbar's height in the window's pixels; the shell's own are those over its zoom
        shell.style.scrollPaddingTop = pinned ? mathCeil(toolbar.getBoundingClientRect().height / scale) + "px" : "";
    }
}

/**
 * Keeps {@link fitLayout} applied as the window changes size, and as the toolbar does -- its status
 * and totals wrap onto more lines as they change.
 */
export function watchLayout(): void {
    var win: any = typeof window !== "undefined" ? window : null;
    if (win && win.addEventListener) {
        win.addEventListener("resize", fitLayout);
    }

    var shell = _shell();
    var toolbar = shell && shell.querySelector ? shell.querySelector(".toolbar") : null;
    var Observer: any = win && typeof win.ResizeObserver === "function" ? win.ResizeObserver : null;
    if (toolbar && Observer) {
        new Observer(function() {
            fitLayout();
        }).observe(toolbar);
    }
}
