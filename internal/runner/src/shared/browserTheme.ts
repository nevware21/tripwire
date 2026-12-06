/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import {
    arrForEach, arrIndexOf, arrMap, asString, getKnownSymbol, isArray, isNumber, isPlainObject, isString, objGetOwnPropertyDescriptor, objGetPrototypeOf, objHasOwnProperty,
    objKeys, objToString, strLower, strSlice, strSplit, strTrim, WellKnownSymbols
} from "@nevware21/ts-utils";
import { IBrowserUiTheme } from "../ux/types/BrowserUiTheme";

/** A theme the interactive page offers. */
export interface IBrowserThemeInfo {
    // The page's data-theme, and the word --browser-theme names it by
    id: string;
    // What the Appearance panel calls it
    name: string;
    // Whether it is dark, which the color-blind palette and the page's scrollbars follow: left out
    // for System, which follows the operating system's setting
    dark?: boolean;
    // More words the Appearance panel's search finds it by
    keywords?: string;
}

/**
 * Every theme, in the order the Appearance panel lists them -- the one list the panel, the
 * `--browser-theme` words and its help text, the page's server-rendered attributes and its
 * stylesheets' `data-scheme` all come from, so a theme added here is one entry and its stylesheet
 * rules. The config's `BrowserUiColorScheme` type names the same ids, which a test holds it to.
 */
export const BROWSER_THEMES: IBrowserThemeInfo[] = [
    { id: "system", name: "System", keywords: "auto default operating" },
    { id: "light", name: "Light", dark: false },
    { id: "dark", name: "Dark", dark: true },
    { id: "dim", name: "Low light", dark: true, keywords: "dim night warm" }
];

/** The smallest and largest zoom the interactive page takes, as a whole percentage. */
export const BROWSER_ZOOM_MIN = 50;
export const BROWSER_ZOOM_MAX = 300;

/**
 * The window size, in the page's own zoomed pixels, at or below which the page takes its compact
 * layout (`layout-narrow` and `layout-short` in base.css): media queries would measure the window
 * alone, and a zoomed page needs its compact layout sooner.
 */
export const BROWSER_NARROW_WIDTH = 600;
export const BROWSER_SHORT_HEIGHT = 500;

const _VISIONS = [ "standard", "colorblind" ];

const _PART_NAMES: { [part: string]: string } = {
    scheme: "color scheme",
    vision: "color vision setting",
    zoom: "zoom"
};

const _ZOOM = /^(\d+)%?$/;

/** The theme `id` names, or null for one the page does not have. */
export function findBrowserTheme(id: any): IBrowserThemeInfo | null {
    for (var lp = 0; lp < BROWSER_THEMES.length; lp++) {
        if (BROWSER_THEMES[lp].id === id) {
            return BROWSER_THEMES[lp];
        }
    }

    return null;
}

/** Every word a browser theme can be made of, besides a zoom, for an error message. */
export const BROWSER_THEME_WORDS = arrMap(BROWSER_THEMES, function(theme) {
    return theme.id;
}).concat(_VISIONS);

/** `--browser-theme`'s line of the CLI's help text, from the same lists. */
export function browserThemeHelp(): string {
    return "How the interactive page opens: any of " + arrMap(BROWSER_THEMES, function(theme) {
        return theme.id;
    }).join("|") + ", " + _VISIONS.join("|") + ", and a whole-percent zoom from " + BROWSER_ZOOM_MIN + "% to " + BROWSER_ZOOM_MAX + "% (eg. 125%; the % may be left off), comma separated";
}

function _zoomError(text: string): string {
    return "zoom \"" + text + "\" is outside " + BROWSER_ZOOM_MIN + "% to " + BROWSER_ZOOM_MAX + "%";
}

/** What a part takes, for an error naming a value it does not. */
function _expected(part: string): string {
    if (part === "scheme") {
        return arrMap(BROWSER_THEMES, function(theme) {
            return theme.id;
        }).join(", ");
    }

    return part === "vision" ? _VISIONS.join(" or ") : "a whole percentage from " + BROWSER_ZOOM_MIN + "% to " + BROWSER_ZOOM_MAX + "%";
}

/** Whether `value` can be a word: a string, or a number for a zoom; never an object, whose text is its own code's. */
function _isWord(value: any): boolean {
    return isString(value) || isNumber(value);
}

/**
 * The tag Object.prototype.toString gives `value` ("Map", "Date"), or "" where a Symbol.toStringTag
 * getter would have to run to give it: a theme is read without running anything of the value's own.
 */
function _tagOf(value: any): string {
    var toStringTag = getKnownSymbol<symbol>(WellKnownSymbols.toStringTag);
    for (var target = value, depth = 0; toStringTag && target && depth < 20; depth++) {
        var desc = objGetOwnPropertyDescriptor(target, toStringTag);
        if (desc) {
            if (!("value" in desc)) {
                return "";
            }

            break;
        }

        var next = objGetPrototypeOf(target);
        if (next === target) {
            // An older runtime gives the top of the chain as its own prototype
            break;
        }

        target = next;
    }

    return strSlice(objToString(value), 8, -1);
}

/** What kind of value `value` is, for an error: "an array", "an object", "a boolean", "a Map", "null". */
function _kind(value: any): string {
    if (value === null) {
        return "null";
    }

    var kind: string = isArray(value) ? "array" : typeof value;
    if (kind === "object" && !isPlainObject(value)) {
        // A Map, a Date, a class's instance: named by its tag, where reading that runs nothing of its own
        var tag = _tagOf(value);
        kind = tag && tag !== "Object" ? tag : "object";
    }

    return (/^[aeiouAEIOU]/.test(kind) ? "an " : "a ") + kind;
}

/** The part one word names, and its value -- or an error, showing it as `written`. */
function _readWord(word: string, written: string): { part?: keyof IBrowserUiTheme, value?: any, error?: string } {
    if (findBrowserTheme(word)) {
        return { part: "scheme", value: word };
    }

    if (arrIndexOf(_VISIONS, word) !== -1) {
        return { part: "vision", value: word };
    }

    var zoom = _ZOOM.exec(word);
    if (zoom) {
        var percent = +zoom[1];
        return percent < BROWSER_ZOOM_MIN || percent > BROWSER_ZOOM_MAX ? { error: _zoomError(written) } : { part: "zoom", value: percent };
    }

    return {
        error: "unknown word \"" + written + "\" (expected any of " + BROWSER_THEME_WORDS.join(", ") +
            ", or a zoom from " + BROWSER_ZOOM_MIN + "% to " + BROWSER_ZOOM_MAX + "%)"
    };
}

/** A part's value as it was written: a zoom with its "%". */
function _word(part: keyof IBrowserUiTheme, value: any): string {
    return part === "zoom" ? value + "%" : asString(value);
}

/**
 * The words an object form names, one per part, checking that it names only the parts there are,
 * each with a value of its own kind. An empty value is no value, as an empty word is in a list.
 */
function _objectWords(value: any): { words?: string[], error?: string } {
    var words: string[] = [];
    var keys = objKeys(value);
    for (var lp = 0; lp < keys.length; lp++) {
        var key = keys[lp];
        if (!objHasOwnProperty(_PART_NAMES, key)) {
            return { error: "unknown part \"" + key + "\" (expected scheme, vision or zoom)" };
        }

        var part = value[key];
        if (part === undefined || part === null) {
            continue;
        }

        if (!_isWord(part)) {
            return { error: "the " + _PART_NAMES[key] + " is " + _kind(part) + ", not a word (expected " + _expected(key) + ")" };
        }

        var written = strTrim(asString(part));
        var word = strLower(written);
        if (!word) {
            continue;
        }

        // Each part's own value: a zoom in its own place is never read as a scheme, nor the reverse
        var read = _readWord(word, written);
        if (read.part !== key && !(key === "zoom" && _ZOOM.test(word))) {
            read = { error: "\"" + written + "\" is not a " + _PART_NAMES[key] + " (expected " + _expected(key) + ")" };
        }

        if (read.error) {
            return { error: read.error };
        }

        words.push(word);
    }

    return { words: words };
}

/**
 * Reads a browser theme -- `--browser-theme`'s value, or `browserTheme` from a config file -- as a
 * comma separated list of words, an array of them (each of which may be such a list too), or an
 * {@link IBrowserUiTheme} object. Each word names one part: a color scheme (an id from
 * {@link BROWSER_THEMES}: `system`, `light`, `dark`, `dim`), a color vision setting (`standard`,
 * `colorblind`) or a zoom, as a whole percentage from {@link BROWSER_ZOOM_MIN} to
 * {@link BROWSER_ZOOM_MAX} (`125%`, or `125` where a shell or a batch file would take the `%`).
 * Case, and spaces around a word, are ignored, as is an unset (undefined, null or empty) value, part
 * or entry of a list. Returns an error for a word it does not know, a zoom out of range, two different
 * words for the same part, or a value of another kind -- a list entry that is not a word, or an object
 * that is not a plain one -- never throwing, whatever it is given.
 */
export function parseBrowserTheme(value: string | string[] | IBrowserUiTheme): { theme?: IBrowserUiTheme, error?: string } {
    try {
        return _parseBrowserTheme(value);
    } catch (e) {
        // A value that throws when looked at -- a revoked proxy, a getter that throws -- is no theme
        return { error: "a browser theme could not be read: " + _thrown(e) };
    }
}

/** What a value that threw said, without its own toString throwing too. */
function _thrown(e: any): string {
    try {
        return asString(e && isString(e.message) ? e.message : e);
    } catch (e2) {
        return "it threw";
    }
}

function _parseBrowserTheme(value: string | string[] | IBrowserUiTheme): { theme?: IBrowserUiTheme, error?: string } {
    var words: string[] = [];
    if (value === undefined || value === null) {
        return { theme: {} };
    }

    if (typeof value === "object" && !isArray(value)) {
        if (!isPlainObject(value)) {
            return { error: "a browser theme is words, or an object of scheme, vision and zoom -- not " + _kind(value) };
        }

        var fromObject = _objectWords(value);
        if (fromObject.error) {
            return { error: fromObject.error };
        }

        words = fromObject.words;
    } else {
        var list = isArray(value);
        var entries: any[] = list ? (value as any[]) : [ value ];
        for (var idx = 0; idx < entries.length; idx++) {
            if (entries[idx] === undefined || entries[idx] === null) {
                // An unset entry (a JavaScript config's unset environment variable) is no value
                continue;
            }

            if (!_isWord(entries[idx])) {
                return {
                    error: list
                        ? "each entry of a browser theme list is a word -- not " + _kind(entries[idx])
                        : "a browser theme is words, or an object of scheme, vision and zoom -- not " + _kind(entries[idx])
                };
            }

            arrForEach(strSplit(asString(entries[idx]), ","), function(word) {
                words.push(word);
            });
        }
    }

    var theme: any = {};
    for (var lp = 0; lp < words.length; lp++) {
        var written = strTrim(asString(words[lp]));
        var word = strLower(written);
        if (!word) {
            continue;
        }

        var found = _readWord(word, written);
        if (found.error) {
            return { error: found.error };
        }

        if (theme[found.part] !== undefined && theme[found.part] !== found.value) {
            return { error: "\"" + _word(found.part, theme[found.part]) + "\" and \"" + _word(found.part, found.value) + "\" are both a " + _PART_NAMES[found.part] };
        }

        theme[found.part] = found.value;
    }

    return { theme: theme };
}

/** `override`'s parts in place of `base`'s, and `base`'s for the parts `override` leaves out. */
export function mergeBrowserThemes(base: IBrowserUiTheme | undefined, override: IBrowserUiTheme | undefined): IBrowserUiTheme {
    var merged: IBrowserUiTheme = {};
    arrForEach([ base, override ], function(theme) {
        if (theme) {
            arrForEach(objKeys(theme) as Array<keyof IBrowserUiTheme>, function(part) {
                (merged as any)[part] = theme[part];
            });
        }
    });

    return merged;
}

/**
 * Two config files' `browserTheme` values as one, the later replacing only the parts it names -- as
 * `--browser-theme` does over them all. A value that does not parse is kept as it is (the first
 * such), so the run reports it.
 */
export function mergeBrowserThemeValues(base: any, override: any): any {
    var baseTheme = parseBrowserTheme(base);
    if (baseTheme.error) {
        return base;
    }

    var overrideTheme = parseBrowserTheme(override);
    if (overrideTheme.error) {
        return override;
    }

    return mergeBrowserThemes(baseTheme.theme, overrideTheme.theme);
}
