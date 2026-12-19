/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { gray, replaceAnsi, yellow } from "@nevware21/chromacon";
import { IPromise } from "@nevware21/ts-async";
import { arrForEach, arrMap, arrSlice, arrSome, asString, isArray, isString, strAt, strIndexOf, strReplace, strSplit, strSubstring } from "@nevware21/ts-utils";
import { getRunningTitle, watchRunning } from "../shared/suiteNames";
import { afterTimerTick } from "../shared/timers";

/**
 * A promise rejection of the node target's run that nothing handled before the run ended.
 */
export interface IUnhandledRejection {
    /** What the promise was rejected with. */
    reason: any;

    /**
     * The test, or the hook and its suite, that was running, or had run last, when Node reported the
     * rejection: its full title, its suites' and its own joined with " > ". Empty before the first test or
     * hook started: as a module `--require` preloads, or a test file, loaded. Not always the one that
     * made it: Node reports a rejection only once the code that is running has nothing left to do
     * without waiting, and tests that do not wait run one after another with none, so one a
     * synchronous test makes is reported with the last of them.
     */
    during: string;

    /** Whether that test or hook had already ended when Node reported the rejection. */
    after: boolean;
}

/**
 * Keeps the node target's run going through promise rejections that nothing handles, and gives them back
 * when the run is over. See {@link createRejectionTracker}.
 */
export interface IRejectionTracker {
    /** Registered with the run's test runner: tells the tracker which test or hook is running. */
    listener: {
        onStart(event: any, context: any): void;
        onDone(event: any, context: any): void;
    };

    /**
     * Once the run has ended: waits for Node to report a rejection the last test left, and gives back
     * every rejection that was never handled, in the order Node reported them. From then on a rejection
     * nothing handles goes to the tracker's `onLate` instead, until the next run's tracker replaces this
     * one: no part of the run's result, it must not end the process, or a watch, either.
     */
    finish(): IPromise<IUnhandledRejection[]>;

    /** Stops listening, as the next run's tracker has it do. Safe to call more than once. */
    stop(): void;
}

interface IProcessEvents {
    on(event: string, listener: (...args: any[]) => void): any;
    removeListener(event: string, listener: (...args: any[]) => void): any;
}

interface IPendingRejection extends IUnhandledRejection {
    promise: any;
}

// The whole option, alone or with its =value, which Node also takes with an underscore: so that a path
// such as `--require ./no--unhandled-rejections.js` is not taken for it
const _UNHANDLED_REJECTIONS_OPTION = /^--unhandled[-_]rejections(?:=|$)/;

/**
 * NODE_OPTIONS as Node splits it into options: at each space outside double quotes, which are
 * dropped, and within which a backslash escapes the next character. So the quoted
 * `"--unhandled-rejections=warn"` that Windows' `set NODE_OPTIONS="..."` keeps is the option, and
 * `--title="a --unhandled-rejections=warn"` is a title.
 * @param value - The NODE_OPTIONS environment variable.
 */
function _splitNodeOptions(value: string): string[] {
    const args: string[] = [];
    let inString = false;
    let startArg = true;
    for (let idx = 0; idx < value.length; idx++) {
        let ch = strAt(value, idx);
        if (ch === "\\" && inString && idx + 1 < value.length) {
            ch = strAt(value, ++idx);
        } else if (ch === " " && !inString) {
            startArg = true;
            continue;
        } else if (ch === "\"") {
            inString = !inString;
            continue;
        }

        if (startArg) {
            args.push(ch);
            startArg = false;
        } else {
            args[args.length - 1] += ch;
        }
    }

    return args;
}

/**
 * Whether Node was started with an `--unhandled-rejections` mode of its own -- as a flag, or in
 * NODE_OPTIONS -- which a run keeps to, rather than tracking the rejections itself. Node reads
 * NODE_OPTIONS only up to its first word that is not an option, unless that word is the value of the
 * option before it, given without `=`, which a lone `-` never is: an option after it is ignored, and so
 * it is here. Which options take a value is Node's to know, so a word after one that takes none ends
 * Node's reading but is passed over here as its value: Node ignores the mode in
 * `--inspect 9229 --unhandled-rejections=warn`, as `--inspect` takes a port only after `=`, but it is
 * found here.
 * @param execArgv - The node process's own flags (`process.execArgv`).
 * @param nodeOptions - The NODE_OPTIONS environment variable.
 */
export function _hasUnhandledRejectionsMode(execArgv: string[] | undefined, nodeOptions: string | undefined): boolean {
    function isMode(arg: any) {
        return isString(arg) && _UNHANDLED_REJECTIONS_OPTION.test(arg);
    }

    let found = arrSome(isArray(execArgv) ? execArgv : [], isMode);
    if (isString(nodeOptions)) {
        const args = _splitNodeOptions(nodeOptions);
        let mayTakeValue = false;
        for (let idx = 0; idx < args.length; idx++) {
            const arg = args[idx];
            if (arg.length > 1 && strAt(arg, 0) === "-") {
                found = found || isMode(arg);
                mayTakeValue = strIndexOf(arg, "=") === -1;
            } else if (mayTakeValue && arg !== "-") {
                // The value of the option before it, as in `--title abc`
                mayTakeValue = false;
            } else {
                break;
            }
        }
    }

    return found;
}

// The last run's tracker, which listens on once its run is over -- a timer or a socket the tests left can
// still reject -- until the next run's tracker replaces it
let _lastTracker: IRejectionTracker | null = null;

/**
 * For one run of the node target: listens for promise rejections that nothing handles, as Mocha does, so
 * that one no longer ends the CLI -- with Node's own stack, no summary and exit code 1 -- the moment Node
 * notices it. A rejection handled later (Node's `rejectionHandled`) is forgotten again; the rest are given
 * back by {@link IRejectionTracker.finish}, for the run to report. Mocha lets them pass without a word.
 * Making a tracker stops the one made before it.
 * @param proc - The process to listen on: `process`, or a stand-in for a test.
 * @param execArgv - The node process's own flags.
 * @param nodeOptions - The NODE_OPTIONS environment variable.
 * @param onLate - Given each rejection nothing handles after finish(), which Mocha keeps from ending the
 * process too.
 * @returns The tracker, or null when Node was given an `--unhandled-rejections` mode, which then applies.
 */
export function createRejectionTracker(proc: IProcessEvents, execArgv?: string[], nodeOptions?: string, onLate?: (reason: any) => void): IRejectionTracker | null {
    if (_lastTracker) {
        _lastTracker.stop();
        _lastTracker = null;
    }

    if (_hasUnhandledRejectionsMode(execArgv, nodeOptions)) {
        return null;
    }

    const pending: IPendingRejection[] = [];
    const watch = watchRunning();
    let during = "";
    let running = false;
    let listening = true;
    let finished = false;

    function _onUnhandled(reason: any, promise: any) {
        if (finished) {
            if (onLate) {
                onLate(reason);
            }
        } else {
            pending.push({ reason: reason, promise: promise, during: during, after: !!during && !running });
        }
    }

    function _onHandled(promise: any) {
        for (let idx = 0; idx < pending.length; idx++) {
            if (pending[idx].promise === promise) {
                pending.splice(idx, 1);
                break;
            }
        }
    }

    function stop() {
        if (listening) {
            listening = false;
            proc.removeListener("unhandledRejection", _onUnhandled);
            proc.removeListener("rejectionHandled", _onHandled);
        }
    }

    proc.on("unhandledRejection", _onUnhandled);
    proc.on("rejectionHandled", _onHandled);

    const tracker: IRejectionTracker = {
        listener: {
            onStart: (_event: any, context: any) => {
                const ctx = context && context.v;
                if (ctx && (ctx.test || ctx.hook)) {
                    watch.start(ctx);
                    during = getRunningTitle(ctx);
                    running = true;
                }
            },
            onDone: (_event: any, context: any) => {
                const ctx = context && context.v;
                if (ctx && (ctx.test || ctx.hook)) {
                    // The end of a test's beforeEach, or afterEach, hook is not the end of the test
                    const resumed = watch.done(ctx);
                    if (resumed) {
                        during = getRunningTitle(resumed);
                    }

                    running = !!resumed;
                }
            }
        },
        finish: () => {
            // Node reports a rejection once the microtasks that could still handle it have run: a timer
            // fires after that, so one the last test left is in the list
            return afterTimerTick().then(() => {
                finished = true;

                return arrMap(pending, (entry) => ({ reason: entry.reason, during: entry.during, after: entry.after }));
            });
        },
        stop: stop
    };

    _lastTracker = tracker;

    return tracker;
}

/** As much of a rejection's reason as the warning shows: of its first line, this many characters at most. */
const _MAX_REASON = 200;

/**
 * What a promise was rejected with, as one line of the warning: its first line, with no control
 * character below a space, nor DEL -- a terminal's colour or cursor codes are not for the reason to
 * send -- and cut short.
 * @param reason - What the promise was rejected with.
 */
export function _describeReason(reason: any): string {
    let text: string;
    try {
        text = asString(reason);
    } catch (e) {
        // Object.create(null), or a toString that throws
        return "a value with no text of its own";
    }

    // Its ANSI escape sequences dropped, and any other control character below a space, or DEL, shown as "?"
    // eslint-disable-next-line no-control-regex
    text = strReplace(replaceAnsi(strSplit(text, /\r?\n/)[0], ""), /[\x00-\x1f\x7f]/g, "?");

    return text.length > _MAX_REASON ? strSubstring(text, 0, _MAX_REASON - 3) + "..." : text;
}

/**
 * Names the promise rejections of a node run that nothing handled. As in Mocha, the run does not fail
 * on them -- a test often leaves one on purpose -- but each is named, with the test that was running
 * when Node reported it, so that one hiding a bug is seen. `--unhandled-rejections=strict` (in
 * NODE_OPTIONS) has Node throw each instead, which fails the test that is running when it does, or the
 * run when none is.
 * @param rejections - What {@link IRejectionTracker.finish} gave back: the first three are named.
 */
export function _reportUnhandledRejections(rejections: IUnhandledRejection[]): void {
    const count = rejections.length;
    if (!count) {
        return;
    }

    console.warn(yellow(count + (count === 1 ? " promise rejection was" : " promise rejections were") + " never handled") +
        gray(" -- as in Mocha, the run does not fail on them; NODE_OPTIONS=--unhandled-rejections=strict makes each one a failure"));
    arrForEach(arrSlice(rejections, 0, 3), (rejection) => {
        // Node reports a rejection once the code that is running has nothing left to do without waiting:
        // a synchronous test's, with the last of the tests run with it, which is the one named
        const when = rejection.during ? (rejection.after ? "after " : "during ") + rejection.during : "before the tests started";
        console.warn("  " + _describeReason(rejection.reason) + gray("  (reported " + when + ")"));
    });

    if (count > 3) {
        console.warn(gray("  and " + (count - 3) + " more"));
    }
}

/**
 * A promise rejection nothing handled once the run was over, which Node no longer ends the process for:
 * a tracker's `onLate`.
 * @param reason - What the promise was rejected with.
 */
export function _reportLateRejection(reason: any): void {
    console.warn(yellow("A promise rejection was never handled, after the run was over: ") + _describeReason(reason));
}
