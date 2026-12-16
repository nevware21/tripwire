/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as path from "path";
import { doAwait, IPromise } from "@nevware21/ts-async";
import {
    arrForEach, arrIndexOf, asString, isFiniteNumber, isPlainObject, isString, isUnsafePropKey, mathRandom, objCreate, objHasOwnProperty, objKeys,
    strSubstring
} from "@nevware21/ts-utils";
import { getCacheDir } from "../compile/cacheStore";
import { IServerRequest } from "../interfaces/IServerRequest";
import { _readRequestBody } from "../server/readRequestBody";
import { parseBrowserTheme } from "../shared/browserTheme";
import { IBrowserUiTheme } from "../ux/types/BrowserUiTheme";

/*
 * The choices made in the interactive page's Appearance panel, kept for the project between runs.
 *
 * They are kept by the server, in the runner's cache directory, rather than in the browser's storage:
 * the server listens on a new port each run, so a browser would keep a choice for one run only, and
 * the page shares its origin -- and its storage -- with the tests in its frame, which may read or
 * clear it.
 *
 * Each choice is kept with the run's value it was made over, and applies only while the run's value
 * is still that one: changing --browser-theme or a config file's browserTheme takes effect again,
 * and choosing what the run sets forgets the choice.
 */

const _FILE_NAME = "ui-settings.json";

// The version of the file's layout this reads and writes; a file of any other is left alone
const _VERSION = 1;

// The most a POST to api/ui-settings may send: a theme is a few dozen bytes
const _MAX_BODY_BYTES = 4096;

// The value a part has when neither the run nor a choice sets it
const _NONE: { [part: string]: any } = { scheme: "system", vision: "standard", zoom: 100 };

// What Windows answers a rename onto a file another program has open -- for a moment, as a virus
// scanner or another run reading it does -- which is tried again, briefly, before giving up
const _RENAME_RETRY_CODES = [ "EPERM", "EACCES", "EBUSY" ];
const _RENAME_ATTEMPTS = 5;

interface IStoredChoice {
    value: any;
    over: any;
}

interface ILoaded {
    choices: { [part: string]: IStoredChoice };
    // Each part's entry as the file has it, read or not -- one this does not know (a later tripwire's
    // part, or a theme it has and this does not) is kept as it is when another part is saved
    entries: { [part: string]: any };
    // False for a file this does not understand (a later tripwire's), or that is there but cannot be
    // read just now, which saving must not replace
    writable: boolean;
}

/** What {@link IUiSettingsStore.save} did. */
export interface IUiSettingsSaved {
    /** The choices then in effect. */
    chosen: IBrowserUiTheme;

    /** Why nothing was kept, when nothing was. */
    error?: string;
}

/** The Appearance choices for one run, read from and written to the project's cache directory. */
export interface IUiSettingsStore {
    /** The choices in effect: each made over the value the run still has for that part. */
    chosen(): IBrowserUiTheme;

    /**
     * Keeps each part of `choices` -- or forgets it, when it is what the run sets anyway -- and
     * returns the choices then in effect, or why they could not be kept. A part that does not parse
     * changes nothing.
     */
    save(choices: IBrowserUiTheme): IUiSettingsSaved;
}

/** The run's value for each part, the page's own default where the run sets none. */
function _runValue(runTheme: IBrowserUiTheme | undefined, part: string): any {
    const value = runTheme ? (runTheme as any)[part] : undefined;

    return value !== undefined ? value : _NONE[part];
}

/** Blocks for `ms`: the moment a rename is retried after, in a handler that answers synchronously. */
function _pause(ms: number): void {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function _renameWithRetry(from: string, to: string): void {
    for (let attempt = 1; ; attempt++) {
        try {
            // eslint-disable-next-line security/detect-non-literal-fs-filename
            fs.renameSync(from, to);
            return;
        } catch (e: any) {
            if (attempt >= _RENAME_ATTEMPTS || arrIndexOf(_RENAME_RETRY_CODES, e && e.code) === -1) {
                throw e;
            }

            _pause(attempt * 20);
        }
    }
}

/**
 * The Appearance choices for a run started in `cwd` with `runTheme` (its --browser-theme over its
 * config files). Nothing here is required: an unreadable or unwritable file is no choices.
 */
export function createUiSettingsStore(cwd: string, runTheme: IBrowserUiTheme | undefined): IUiSettingsStore {
    function _file(): string | null {
        const dir = getCacheDir(cwd);

        return dir ? path.join(dir, _FILE_NAME) : null;
    }

    /**
     * `value` as `part` takes it -- "Dark" as "dark", "125%" as 125 -- or undefined for a value it
     * does not take. A choice kept in the file is compared and drawn as this, never as written there.
     */
    function _partValue(part: string, value: any): any {
        const parsed = value === undefined || value === null ? null : parseBrowserTheme({ [part]: value });

        return parsed && !parsed.error && parsed.theme ? (parsed.theme as any)[part] : undefined;
    }

    function _load(): ILoaded {
        const file = _file();
        const loaded: ILoaded = { choices: {}, entries: {}, writable: true };
        let text: string | null = null;
        try {
            // eslint-disable-next-line security/detect-non-literal-fs-filename
            text = file && fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
        } catch (e) {
            // There, but not readable just now: no choices, and none saved over the ones it holds
            loaded.writable = false;
            return loaded;
        }

        let parsed: any = null;
        try {
            parsed = text ? JSON.parse(text) : null;
        } catch (e) {
            // Not JSON (a half-edited file): no choices, and the next save replaces it
        }

        const content: any = isPlainObject(parsed) ? parsed : {};
        if (content.version !== undefined && content.version !== _VERSION) {
            loaded.writable = false;
            return loaded;
        }

        const stored: any = isPlainObject(content.choices) ? content.choices : {};
        arrForEach(objKeys(stored), function(part) {
            if (!isUnsafePropKey(part) && isPlainObject(stored[part])) {
                loaded.entries[part] = stored[part];
            }
        });

        arrForEach(objKeys(_NONE), function(part) {
            const entry = loaded.entries[part];
            // A value that no longer parses (an edited file, a theme since removed) is no choice
            const value = entry ? _partValue(part, entry.value) : undefined;
            const over = entry ? _partValue(part, entry.over) : undefined;
            if (value !== undefined && over !== undefined) {
                loaded.choices[part] = { value: value, over: over };
            }
        });

        return loaded;
    }

    /** Writes `entries` as the file's choices, returning why it could not, or undefined once it has. */
    function _write(entries: { [part: string]: any }): string | undefined {
        const file = _file();
        if (!file) {
            return "there is no cache directory to keep them in";
        }

        // Written to a name of its own and renamed into place, so another run reading the file sees
        // the choices before or after, never half of them -- as the compile cache's entries are
        const temp = file + "." + process.pid + "." + strSubstring(mathRandom().toString(36), 2) + ".tmp";
        try {
            // eslint-disable-next-line security/detect-non-literal-fs-filename
            fs.writeFileSync(temp, JSON.stringify({ version: _VERSION, choices: entries }, null, 2), "utf8");
            _renameWithRetry(temp, file);
        } catch (e: any) {
            try {
                // eslint-disable-next-line security/detect-non-literal-fs-filename
                fs.unlinkSync(temp);
            } catch (e2) {
                // Never written
            }

            return "they could not be written to " + file + ": " + (e && e.message ? e.message : String(e));
        }

        return undefined;
    }

    function chosen(): IBrowserUiTheme {
        const choices = _load().choices;
        const result: any = {};
        arrForEach(objKeys(choices), function(part) {
            if (choices[part].over === _runValue(runTheme, part)) {
                result[part] = choices[part].value;
            }
        });

        return result;
    }

    function save(theme: IBrowserUiTheme): IUiSettingsSaved {
        const loaded = _load();
        if (!loaded.writable) {
            return { chosen: chosen(), error: "the file that keeps them could not be read, or is a later tripwire's" };
        }

        // Each part as the file has it, but for those saved here
        const entries = loaded.entries;
        arrForEach(objKeys(theme || {}), function(part) {
            const value = _partValue(part, (theme as any)[part]);
            if (value !== undefined) {
                const over = _runValue(runTheme, part);
                if (value === over) {
                    delete entries[part];
                } else {
                    entries[part] = { value: value, over: over };
                }
            }
        });

        const error = _write(entries);

        return error ? { chosen: chosen(), error: error } : { chosen: chosen() };
    }

    return { chosen: chosen, save: save };
}

// The most pages whose last sends are remembered (see createUiSettingsApiHandler): a page is one load
// of the runner's page, so this is many more than a run sees
const _MAX_PAGES = 256;

/**
 * The page's `api/ui-settings`: GET answers the choices in effect, and POST keeps the parts of the
 * {@link IBrowserUiTheme} it is sent (see {@link IUiSettingsStore.save}) and answers the choices then
 * in effect -- or, naming the problem, 400 for a body that is not a theme, 413 for one far too long
 * to be one, and 503 when the choices could not be kept. A POST that is not the page's own is refused
 * by the server before it gets here (see _refuseRequest).
 *
 * A POST is either a theme, or one the page numbered: `{ page, seq, choices }`, its own name for
 * itself and a number that only goes up. Of a numbered one, a part is kept only when no send from that
 * page numbered later has already set it -- so a send that arrives after a later one (the page sends
 * what is waiting as it goes, while another may still be on its way) changes nothing that one set.
 */
export function createUiSettingsApiHandler(store: IUiSettingsStore): (request: IServerRequest) => IPromise<void> | void {
    // Of each page that numbers its sends, the number of the last send that set each part
    const lastSent: { [page: string]: { [part: string]: number } } = objCreate(null);
    // Those pages, the first to send first
    const pages: string[] = [];

    function _answer(res: any, status: number, body: any) {
        res.statusCode = status;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify(body));
    }

    /** The parts of `theme` a send numbered `seq` from `page` may still set, noting that it set them. */
    function _newer(theme: IBrowserUiTheme, page: string, seq: number): IBrowserUiTheme {
        if (!objHasOwnProperty(lastSent, page)) {
            if (pages.length >= _MAX_PAGES) {
                // The page that first sent is forgotten, never the others: a page still open keeps
                // its numbers, so a send of its own that arrives late still changes nothing
                delete lastSent[asString(pages.shift())];
            }

            pages.push(page);
            lastSent[page] = objCreate(null);
        }

        const last = lastSent[page];
        const newer: any = {};
        arrForEach(objKeys(theme), (part) => {
            if (!objHasOwnProperty(last, part) || last[part] < seq) {
                last[part] = seq;
                newer[part] = (theme as any)[part];
            }
        });

        return newer;
    }

    return function(request: IServerRequest) {
        const res = request.res;
        if (request.method.isGet) {
            _answer(res, 200, { chosen: store.chosen() });
            return;
        }

        if (!request.method.isPost) {
            res.statusCode = 405;
            res.setHeader("allow", "GET, POST");
            res.end("Method Not Allowed");
            return;
        }

        return doAwait(_readRequestBody(request, _MAX_BODY_BYTES), function(body) {
            if (body === null) {
                _answer(res, 413, { error: "a theme is at most " + _MAX_BODY_BYTES + " bytes" });
                return;
            }

            let sent: any = null;
            try {
                sent = JSON.parse(body || "{}");
            } catch (e) {
                // Reported below
            }

            // A send the page numbered: its theme is its choices
            let numbered: { page: string, seq: number } | null = null;
            const envelope: any = sent;
            if (isPlainObject(sent) && isPlainObject(envelope.choices)) {
                const page = envelope.page;
                if (isString(page) && page && page.length <= 64 && !isUnsafePropKey(page) && isFiniteNumber(envelope.seq)) {
                    numbered = { page: page, seq: envelope.seq };
                }

                sent = envelope.choices;
            }

            const parsed = isPlainObject(sent) ? parseBrowserTheme(sent) : { error: "expected a JSON object of scheme, vision and zoom" };
            if (parsed.error) {
                _answer(res, 400, { error: parsed.error });
                return;
            }

            const saved = store.save(numbered ? _newer(parsed.theme, numbered.page, numbered.seq) : parsed.theme);
            if (saved.error) {
                _answer(res, 503, { error: "the Appearance choices were not kept: " + saved.error, chosen: saved.chosen });
                return;
            }

            _answer(res, 200, { chosen: saved.chosen });
        });
    };
}
