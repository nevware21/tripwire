/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { assert } from "@nevware21/tripwire";
import {
    BROWSER_THEME_WORDS, BROWSER_THEMES, BROWSER_ZOOM_MAX, BROWSER_ZOOM_MIN, browserThemeHelp, findBrowserTheme, mergeBrowserThemes, mergeBrowserThemeValues,
    parseBrowserTheme
} from "../../../src/shared/browserTheme";
import { BrowserUiColorScheme } from "../../../src/ux/types/BrowserUiTheme";

/**
 * How the interactive page opens, as `--browser-theme` and the config file's `browserTheme` say it:
 * a list of words, each naming one of three parts -- the color scheme, the color vision setting and
 * the zoom -- and the one list of themes those words, and the page, come from.
 */
describe("browserTheme", () => {
    describe("BROWSER_THEMES", () => {
        it("should list System first, then each theme by a unique id, saying which are dark", () => {
            assert.deepEqual(BROWSER_THEMES.map((theme) => theme.id), [ "system", "light", "dark", "dim" ]);
            assert.deepEqual(BROWSER_THEMES.map((theme) => theme.name), [ "System", "Light", "Dark", "Low light" ]);
            assert.deepEqual(BROWSER_THEMES.map((theme) => theme.dark), [ undefined, false, true, true ], "System follows the operating system");
            assert.equal(findBrowserTheme("dim"), BROWSER_THEMES[3]);
            assert.isNull(findBrowserTheme("sepia"));
            assert.isNull(findBrowserTheme("constructor"), "not an inherited property");
        });

        it("should be what --browser-theme's color scheme words are, so a theme added there is one the flag takes", () => {
            BROWSER_THEMES.forEach((theme) => {
                assert.isTrue(BROWSER_THEME_WORDS.indexOf(theme.id) !== -1, theme.id);
                assert.deepEqual(parseBrowserTheme(theme.id), { theme: { scheme: theme.id } });
            });
        });

        it("should be the color schemes the config's BrowserUiColorScheme type names, no more and no fewer", () => {
            // The compiler holds this to every member of the type, and to nothing else
            const typed: { [scheme in BrowserUiColorScheme]: true } = { system: true, light: true, dark: true, dim: true };

            assert.deepEqual(BROWSER_THEMES.map((theme) => theme.id), Object.keys(typed));
        });

        it("should be what --browser-theme's help text lists", () => {
            assert.equal(browserThemeHelp(), "How the interactive page opens: any of system|light|dark|dim, standard|colorblind, and a whole-percent zoom from 50% to 300% (eg. 125%; the % may be left off), comma separated");
        });
    });

    describe("parseBrowserTheme", () => {
        it("should name each part by the words that belong to it", () => {
            assert.deepEqual(parseBrowserTheme("system"), { theme: { scheme: "system" } });
            assert.deepEqual(parseBrowserTheme("dim,standard,125%"), { theme: { scheme: "dim", vision: "standard", zoom: 125 } });
            assert.deepEqual(parseBrowserTheme([ "80%", "colorblind" ]), { theme: { zoom: 80, vision: "colorblind" } });
        });

        it("should take any whole percentage from the smallest zoom to the largest, and nothing outside", () => {
            assert.deepEqual([ BROWSER_ZOOM_MIN, BROWSER_ZOOM_MAX ], [ 50, 300 ]);
            assert.deepEqual(parseBrowserTheme("50%,"), { theme: { zoom: 50 } });
            assert.deepEqual(parseBrowserTheme("300%"), { theme: { zoom: 300 } });
            assert.deepEqual(parseBrowserTheme("133%"), { theme: { zoom: 133 } }, "not only the panel's steps");

            assert.equal(parseBrowserTheme("49%").error, "zoom \"49%\" is outside 50% to 300%");
            assert.equal(parseBrowserTheme("dark,301%").error, "zoom \"301%\" is outside 50% to 300%");
            assert.deepEqual(parseBrowserTheme("125"), { theme: { zoom: 125 } }, "with or without its %, which a batch file would take");
            assert.equal(parseBrowserTheme("25").error, "zoom \"25\" is outside 50% to 300%");
            assert.includes(parseBrowserTheme("12.5%").error, "unknown word \"12.5%\"", "a whole one");
        });

        it("should ignore case, spaces and empty entries, and the same word twice", () => {
            assert.deepEqual(parseBrowserTheme(" Dark ,, 150% , dark, 150%"), { theme: { scheme: "dark", zoom: 150 } });
            assert.deepEqual(parseBrowserTheme(""), { theme: {} });
            assert.deepEqual(parseBrowserTheme(undefined), { theme: {} }, "nothing given is no theme");
        });

        it("should read each entry of an array as a list of its own", () => {
            assert.deepEqual(parseBrowserTheme([ "dim,colorblind", " 125% " ]), { theme: { scheme: "dim", vision: "colorblind", zoom: 125 } });
            assert.equal(parseBrowserTheme([ "dim", "light,dark" ]).error, "\"dim\" and \"light\" are both a color scheme");
        });

        it("should read an IBrowserUiTheme, as a JavaScript config can give, checking each part is its own", () => {
            assert.deepEqual(parseBrowserTheme({ scheme: "Dim", vision: "colorblind", zoom: 125 } as any), { theme: { scheme: "dim", vision: "colorblind", zoom: 125 } });
            assert.deepEqual(parseBrowserTheme({ zoom: "150%", scheme: undefined } as any), { theme: { zoom: 150 } }, "a part left undefined is no part");
            assert.equal(parseBrowserTheme({ scheme: "125%" } as any).error, "\"125%\" is not a color scheme (expected system, light, dark, dim)");
            assert.equal(parseBrowserTheme({ zoom: "dark" } as any).error, "\"dark\" is not a zoom (expected a whole percentage from 50% to 300%)");
            assert.equal(parseBrowserTheme({ zoom: 400 }).error, "zoom \"400\" is outside 50% to 300%");
            assert.equal(parseBrowserTheme({ colour: "dark" } as any).error, "unknown part \"colour\" (expected scheme, vision or zoom)");
        });

        it("should say of a value an object's part does not take what that part does take", () => {
            assert.equal(parseBrowserTheme({ zoom: 1.25 }).error, "\"1.25\" is not a zoom (expected a whole percentage from 50% to 300%)", "not \"unknown word\"");
            assert.equal(parseBrowserTheme({ scheme: "sepia" } as any).error, "\"sepia\" is not a color scheme (expected system, light, dark, dim)", "listing schemes, not every word");
            assert.equal(parseBrowserTheme({ vision: "mono" } as any).error, "\"mono\" is not a color vision setting (expected standard or colorblind)");
            assert.deepEqual(parseBrowserTheme({ scheme: " ", zoom: 110 } as any), { theme: { zoom: 110 } }, "an empty part is no part, as an empty word in a list is");
        });

        it("should refuse a value that is not a word, rather than read what its own code makes of it, and never throw", () => {
            assert.equal(parseBrowserTheme({ scheme: { toString: 1 } } as any).error, "the color scheme is an object, not a word (expected system, light, dark, dim)");
            assert.equal(parseBrowserTheme({ zoom: [ 125 ] } as any).error, "the zoom is an array, not a word (expected a whole percentage from 50% to 300%)");
            assert.equal(parseBrowserTheme({ vision: Object.create(null) } as any).error, "the color vision setting is an object, not a word (expected standard or colorblind)");
            assert.equal(parseBrowserTheme([ "dark", { toString: () => "light" } ] as any).error, "each entry of a browser theme list is a word -- not an object", "an object is the whole theme's form, never a list entry's");
            assert.equal(parseBrowserTheme([ [ "dark" ] ] as any).error, "each entry of a browser theme list is a word -- not an array");
            assert.equal(parseBrowserTheme(true as any).error, "a browser theme is words, or an object of scheme, vision and zoom -- not a boolean");
            assert.equal(parseBrowserTheme((() => "dark") as any).error, "a browser theme is words, or an object of scheme, vision and zoom -- not a function");
            assert.deepEqual(parseBrowserTheme(Object.create(null)), { theme: {} }, "an object with no parts is no theme");
        });

        it("should refuse an object that is not a plain one, rather than find no parts in it and keep nothing", () => {
            assert.equal(parseBrowserTheme(new Map([ [ "scheme", "dark" ] ]) as any).error, "a browser theme is words, or an object of scheme, vision and zoom -- not a Map");
            assert.equal(parseBrowserTheme(new Date(0) as any).error, "a browser theme is words, or an object of scheme, vision and zoom -- not a Date");
            assert.equal(parseBrowserTheme(/dark/ as any).error, "a browser theme is words, or an object of scheme, vision and zoom -- not a RegExp");
            class Theme {
                get scheme() {
                    return "dark";
                }
            }
            assert.equal(parseBrowserTheme(new Theme() as any).error, "a browser theme is words, or an object of scheme, vision and zoom -- not an object", "its parts are its class's getters, never read");
            assert.equal(parseBrowserTheme({ scheme: new Map() } as any).error, "the color scheme is a Map, not a word (expected system, light, dark, dim)");
            assert.equal(parseBrowserTheme({ scheme: null, zoom: 110 } as any).error, undefined, "a part set to null is unset, as before");
        });

        it("should run nothing of a value's own to name it, and never throw for one that throws when looked at", () => {
            const tagged = Object.defineProperty({}, Symbol.toStringTag, {
                get: () => {
                    throw new Error("a getter of the value's own is never run");
                }
            });
            const instance = Object.create(tagged);
            assert.equal(parseBrowserTheme(instance as any).error, "a browser theme is words, or an object of scheme, vision and zoom -- not an object",
                "named only as an object, its tag being a getter");

            const revocable = Proxy.revocable({}, {});
            revocable.revoke();
            assert.includes(parseBrowserTheme(revocable.proxy as any).error, "a browser theme could not be read", "a revoked proxy");
            assert.includes(parseBrowserTheme([ "dark", revocable.proxy ] as any).error, "a browser theme could not be read", "or one in a list");
        });

        it("should take an unset entry of a list as no value, as an unset part or an empty word is", () => {
            // As a JavaScript config's unset environment variable gives: [ "dim", process.env.TW_ZOOM ]
            assert.deepEqual(parseBrowserTheme([ "dim", undefined ] as any), { theme: { scheme: "dim" } });
            assert.deepEqual(parseBrowserTheme([ null, "125%", "" ] as any), { theme: { zoom: 125 } });
            assert.deepEqual(parseBrowserTheme([ undefined ] as any), { theme: {} });
        });

        it("should show a word in an error as it was written, not as it was compared", () => {
            assert.includes(parseBrowserTheme(" Dakr ").error, "unknown word \"Dakr\"");
            assert.equal(parseBrowserTheme({ scheme: "Sepia" } as any).error,"\"Sepia\" is not a color scheme (expected system, light, dark, dim)");
            assert.equal(parseBrowserTheme("400%").error, "zoom \"400%\" is outside 50% to 300%");
            assert.includes(parseBrowserTheme("125 %").error, "unknown word \"125 %\"", "spaces are ignored around a word, not within one");
        });

        it("should report a word it does not know, listing the ones it does", () => {
            const parsed = parseBrowserTheme("dark,sepia");

            assert.isUndefined(parsed.theme);
            assert.includes(parsed.error, "unknown word \"sepia\"");
            assert.includes(parsed.error, BROWSER_THEME_WORDS.join(", ") + ", or a zoom from 50% to 300%");
            assert.includes(parseBrowserTheme("constructor").error, "unknown word \"constructor\"", "not an inherited property");
        });

        it("should report two different words for the same part", () => {
            assert.equal(parseBrowserTheme("light,dim").error, "\"light\" and \"dim\" are both a color scheme");
            assert.equal(parseBrowserTheme("standard,colorblind").error, "\"standard\" and \"colorblind\" are both a color vision setting");
            assert.equal(parseBrowserTheme("125%,150%").error, "\"125%\" and \"150%\" are both a zoom");
        });
    });

    describe("mergeBrowserThemes", () => {
        it("should take the override's parts, and the base's for the rest", () => {
            assert.deepEqual(mergeBrowserThemes({ scheme: "dark", vision: "colorblind" }, { scheme: "light", zoom: 125 }), { scheme: "light", vision: "colorblind", zoom: 125 });
        });

        it("should cope with either missing", () => {
            assert.deepEqual(mergeBrowserThemes(undefined, { scheme: "dim" }), { scheme: "dim" });
            assert.deepEqual(mergeBrowserThemes({ zoom: 80 }, undefined), { zoom: 80 });
        });
    });

    describe("mergeBrowserThemeValues", () => {
        it("should merge two config files' values part by part, the later winning, in any of their forms", () => {
            assert.deepEqual(mergeBrowserThemeValues("colorblind", "125%"), { vision: "colorblind", zoom: 125 }, "a home config's colorblind survives a project's zoom");
            assert.deepEqual(mergeBrowserThemeValues([ "dark", "colorblind" ], { scheme: "light" }), { scheme: "light", vision: "colorblind" });
        });

        it("should keep a value that does not parse as it is, so the run reports it", () => {
            assert.equal(mergeBrowserThemeValues("neon", "dark"), "neon");
            assert.deepEqual(mergeBrowserThemeValues("dark", [ "huge" ]), [ "huge" ]);
        });
    });
});
