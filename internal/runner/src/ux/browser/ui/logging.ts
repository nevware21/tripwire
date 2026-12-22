/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { ITimerHandler, scheduleTimeoutWith } from "@nevware21/ts-utils";
import { runnerTimers } from "../../../shared/timers";
import { logsEl } from "./dom";
import { MAX_LOG_LINES } from "./shared";
import { logDomQueue, logSendQueue } from "./state";
import { safeToString, resolveUrl, _wasAtBottom, _stickToBottom } from "./utils";
import { appendAnsiSegments, toAnsiSegments } from "./ansi";

let logFlushScheduled = false;
let sendFlushScheduled = false;
let sendTimer: ITimerHandler | null = null;
// Resolves once every currently-queued (and, transitively, every subsequently-queued-while-
// flushing) log entry has actually been POSTed -- or attempted -- to /api/log. AUTO_FINISH
// (puppeteer/headless) mode awaits this (see flushLogsNow) before reporting the run's result,
// since the server/browser get torn down within milliseconds of that result landing: the
// 50ms debounce below is fine for a live interactive session where the page stays open, but
// in headless mode it's a real race that silently drops every not-yet-flushed log line
// (the whole page, timers included, is destroyed before the debounce ever fires).
let flushChain: Promise<void> = Promise.resolve();

export function queueLog(level: any, message: any, pageOnly?: boolean) {
    var normalizedLevel = level || "log";
    var normalizedMessage = String(message == null ? "" : message);
    logDomQueue.push({ level: normalizedLevel, message: normalizedMessage });
    if (!logFlushScheduled) {
        logFlushScheduled = true;
        requestAnimationFrame(flushLogDomQueue);
    }

    // Drawn in the page's log panel only, not sent to the CLI's console
    if (pageOnly) {
        return;
    }

    logSendQueue.push({ level: normalizedLevel, message: normalizedMessage });
    if (!sendFlushScheduled) {
        sendFlushScheduled = true;
        sendTimer = scheduleTimeoutWith(runnerTimers, function() {
            sendTimer = null;
            flushChain = flushChain.then(_drainLogSendQueue);
        }, 50);
    }
}

function flushLogDomQueue() {
    logFlushScheduled = false;
    if (!logsEl || !logDomQueue.length) {
        return;
    }

    var shouldStick = _wasAtBottom(logsEl);
    var fragment = document.createDocumentFragment();

    // Only the newest MAX_LOG_LINES can stay in the panel, so the rest are not drawn at all -- a run
    // that logs in a loop, or a tab in the background that skipped its frames, would otherwise parse
    // and build every queued line in one frame only to remove almost all of them again
    if (logDomQueue.length > MAX_LOG_LINES) {
        logDomQueue.splice(0, logDomQueue.length - MAX_LOG_LINES);
    }

    while (logDomQueue.length) {
        var entry = logDomQueue.shift() as any;
        var line = document.createElement("div");
        // In the colours the CLI's terminal shows the same line in. A reporter's blank spacing
        // line -- which may still carry a colour reset -- stays blank, without the level tag.
        var segments = toAnsiSegments(String(entry.message));
        var blank = !segments.some(function(segment) {
            return !!segment.text.trim();
        });
        line.className = "log-line log-" + entry.level;
        line.textContent = blank ? "" : "[" + entry.level + "] ";
        if (!blank) {
            appendAnsiSegments(line, segments);
        }

        fragment.appendChild(line);
    }

    logsEl.appendChild(fragment);

    while (logsEl.childElementCount > MAX_LOG_LINES) {
        var firstChild = logsEl.firstElementChild;
        if (!firstChild) {
            break;
        }

        logsEl.removeChild(firstChild);
    }

    _stickToBottom(logsEl, shouldStick);
}

function _drainLogSendQueue(): Promise<void> {
    if (!logSendQueue.length) {
        sendFlushScheduled = false;
        return Promise.resolve();
    }

    var entries = logSendQueue.splice(0, logSendQueue.length);
    var request: Promise<any>;
    try {
        request = fetch(resolveUrl("/api/log"), {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ entries: entries })
        });
    } catch (e) {
        // A request that cannot even be made drops these entries, as a failed one does. Thrown from
        // here it rejected the flush chain, which then skipped every later drain: nothing logged
        // after it was ever sent, and the send stayed marked as scheduled, so none was again
        request = Promise.resolve();
    }

    return request.catch(function() {}).then(function() {
        // Only pick up entries queued *during* this request (and keep draining) once it
        // has actually settled, rather than resetting the "scheduled" flag up front --
        // otherwise a burst of logs arriving faster than the server can drain them spawns
        // more and more overlapping, unordered in-flight requests, and Node's console
        // output falls further and further behind the browser UI as a long run progresses.
        // This keeps at most one request in flight, naturally pacing sends to the server's
        // actual response time.
        if (logSendQueue.length) {
            return _drainLogSendQueue();
        }

        sendFlushScheduled = false;
    });
}

/**
 * Cancels the pending debounce timer (if any) and immediately drains every currently- and
 * subsequently-queued log entry, returning a promise that resolves once all of it has been
 * sent (or attempted). See `flushChain`'s doc comment above for why this exists: AUTO_FINISH
 * mode must await this before reporting the run's result, or the page can be torn down out
 * from under the normal 50ms-debounced flush before it ever fires.
 */
export function flushLogsNow(): Promise<void> {
    if (sendTimer !== null) {
        sendTimer.cancel();
        sendTimer = null;
    }

    flushChain = flushChain.then(_drainLogSendQueue);
    return flushChain;
}

export function clearLogs() {
    if (logsEl) {
        logsEl.textContent = "";
    }

    logDomQueue.length = 0;
    logSendQueue.length = 0;
}

export function installConsoleBridge(isInstalled: boolean, setSafeToString: (val: typeof safeToString) => void) {
    if (isInstalled) {
        return;
    }

    var original = { log: console.log, info: console.info, warn: console.warn, error: console.error };
    var levels: Array<"log" | "info" | "warn" | "error"> = ["log", "info", "warn", "error"];

    for (var i = 0; i < levels.length; i++) {
        (function(level) {
            console[level] = function() {
                var args = [];
                for (var a = 0; a < arguments.length; a++) {
                    args.push(arguments[a]);
                }

                var text = "";
                for (var p = 0; p < args.length; p++) {
                    if (p > 0) {
                        text += " ";
                    }
                    text += safeToString(args[p]);
                }

                queueLog(level, text);
                return original[level].apply(console, args);
            };
        })(levels[i]);
    }
}
