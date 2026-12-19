/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import "../support/textImports";
import * as vm from "vm";
import { assert } from "@nevware21/tripwire";
import { objGetPrototypeOf, objHasOwnProperty } from "@nevware21/ts-utils";
import { BROWSER_NARROW_WIDTH, BROWSER_SHORT_HEIGHT } from "../../../src/shared/browserTheme";
import { createBrowserRunnerHtml, createFsDirListingHtml, createHelpHtml, createTestFrameHtml } from "../../../src/ux/browser/ui/resources";
import { stubElement } from "../support/uxDom";

/**
 * The interactive page as the server sends it: the run's --browser-theme and the project's Appearance
 * choices drawn on its app shell, the inline script that fits its layout before it paints, the
 * stylesheets it is built from, and the accessibility basics a page has to declare up front.
 */
/** The page's stylesheet, from its <style> element. */
function _styleOf(html: string): string {
    return html.substring(html.indexOf("<style>") + "<style>".length, html.indexOf("</style>"));
}

/** `text` split at its commas that are not inside parentheses, as a selector list is. */
function _splitTopLevel(text: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let part = "";
    for (let lp = 0; lp < text.length; lp++) {
        const ch = text.charAt(lp);
        depth += ch === "(" ? 1 : (ch === ")" ? -1 : 0);
        if (ch === "," && depth === 0) {
            parts.push(part.trim());
            part = "";
        } else {
            part += ch;
        }
    }

    parts.push(part.trim());

    return parts;
}

/**
 * Every selector in `css`, at any depth -- a rule inside @media or @supports as well as one that is
 * not -- in order. The steps of a @keyframes (from, to, 50%) are not selectors, and are left out.
 */
function _selectors(css: string): string[] {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const found: string[] = [];
    const open: string[] = [];
    let prelude = "";
    for (let lp = 0; lp < text.length; lp++) {
        const ch = text.charAt(lp);
        if (ch === "{") {
            const head = prelude.trim();
            const inKeyframes = open.some((outer) => /^@(-\w+-)?keyframes\b/.test(outer));
            if (head && head.charAt(0) !== "@" && !inKeyframes) {
                found.push.apply(found, _splitTopLevel(head));
            }

            open.push(head);
            prelude = "";
        } else if (ch === "}") {
            open.pop();
            prelude = "";
        } else if (ch === ";") {
            // The end of a declaration, or of an at-rule with no block
            prelude = "";
        } else {
            prelude += ch;
        }
    }

    return found;
}

/** A selector's first compound: what it starts with, up to its first combinator outside parentheses. */
function _firstCompound(selector: string): string {
    let depth = 0;
    for (let lp = 0; lp < selector.length; lp++) {
        const ch = selector.charAt(lp);
        depth += ch === "(" ? 1 : (ch === ")" ? -1 : 0);
        if (depth === 0 && /[\s>+~]/.test(ch)) {
            return selector.substring(0, lp);
        }
    }

    return selector;
}

describe("ux resources", () => {
    describe("createBrowserRunnerHtml", () => {
        function bodyTag(html: string): string {
            return /<body[^>]*>/.exec(html)[0];
        }

        function shellTag(html: string): string {
            return /<div id="appShell"[^>]*>/.exec(html)[0];
        }

        /**
         * Runs the page's inline script -- the first thing in the app shell, before the page paints --
         * against a stand-in shell drawn at `zoom` in a `width` by `height` window, and answers the
         * layout classes it sets.
         */
        function prePaint(html: string, width: number, height: number, zoom?: string, css?: any): string[] {
            const script = /<div id="appShell"[^>]*>\s*<script>([\s\S]*?)<\/script>/.exec(html)[1];
            const shell = stubElement("appShell", "div");
            if (zoom) {
                shell.style.setProperty("--ui-zoom", zoom);
            }
            new Function("document", "window", script)({ currentScript: { parentNode: shell } }, { innerWidth: width, innerHeight: height, CSS: css });

            return [ "layout-narrow", "layout-short" ].filter((cls) => shell.classList.contains(cls));
        }

        it("draws the page in the run's theme on the app shell, with the run's own values beside it for Reset", () => {
            const html = createBrowserRunnerHtml("browser", "slate", { scheme: "dim", vision: "colorblind", zoom: 125 });

            assert.equal(shellTag(html), "<div id=\"appShell\" class=\"app-shell style-slate\" data-default-theme=\"dim\" data-default-vision=\"colorblind\" data-default-zoom=\"125\" " +
                "data-theme=\"dim\" data-scheme=\"dark\" data-vision=\"colorblind\" style=\"--ui-zoom: 1.25\" tabindex=\"-1\">");
            assert.equal(bodyTag(html), "<body data-runner-target=\"browser\">", "nothing on the body, which a test's own content may share");
            assert.equal(html.indexOf("localStorage"), -1, "nor anything in the browser's storage");
        });

        it("draws the project's Appearance choices over the run's theme", () => {
            const html = createBrowserRunnerHtml("worker", "classic", { scheme: "dark", zoom: 150 }, { scheme: "light", vision: "colorblind" });

            assert.equal(shellTag(html), "<div id=\"appShell\" class=\"app-shell style-classic\" data-default-theme=\"dark\" data-default-zoom=\"150\" " +
                "data-theme=\"light\" data-scheme=\"light\" data-vision=\"colorblind\" style=\"--ui-zoom: 1.5\" tabindex=\"-1\">");
        });

        it("carries only the parts the run set, and nothing without a theme", () => {
            assert.equal(shellTag(createBrowserRunnerHtml("worker", "classic", { zoom: 80 })),
                "<div id=\"appShell\" class=\"app-shell style-classic\" data-default-zoom=\"80\" style=\"--ui-zoom: 0.8\" tabindex=\"-1\">");
            assert.equal(shellTag(createBrowserRunnerHtml("browser", "classic")), "<div id=\"appShell\" class=\"app-shell style-classic\" tabindex=\"-1\">");
            assert.equal(shellTag(createBrowserRunnerHtml("browser", "classic", { scheme: "system", zoom: 100 })),
                "<div id=\"appShell\" class=\"app-shell style-classic\" data-default-theme=\"system\" data-default-zoom=\"100\" tabindex=\"-1\">", "System and 100% draw nothing");
            assert.equal(createBrowserRunnerHtml("browser", "classic").indexOf("__RUNNER_"), -1, "every placeholder filled");
        });

        it("escapes the run's values, and draws only what the page has, as a custom caller could pass anything", () => {
            const html = createBrowserRunnerHtml("browser", "classic", { scheme: "dark\" onload=\"x" as any, zoom: 9000 }, { scheme: "<b>" as any, zoom: 12.5 });

            assert.includes(shellTag(html), "data-default-theme=\"dark&quot; onload=&quot;x\"");
            assert.equal(shellTag(html).indexOf("data-theme="), -1, "no theme the page does not have");
            assert.equal(shellTag(html).indexOf("--ui-zoom"), -1, "no zoom out of range, or not whole");
        });

        it("sets the compact layout before the page first paints, by the window's size at the page's zoom", () => {
            const html = createBrowserRunnerHtml("browser", "slate");

            assert.deepEqual(prePaint(html, 1200, 720), [], "a desktop window");
            assert.deepEqual(prePaint(html, 1200, 720, "2"), [ "layout-narrow", "layout-short" ], "the same window at 200%: 600 by 360");
            assert.deepEqual(prePaint(html, 390, 760), [ "layout-narrow" ], "a phone");
            assert.deepEqual(prePaint(html, BROWSER_NARROW_WIDTH + 1, BROWSER_SHORT_HEIGHT), [ "layout-short" ], "at the thresholds the page itself uses");
            assert.deepEqual(prePaint(html, 1200, 720, "2", { supports: () => true }), [ "layout-narrow", "layout-short" ], "in a browser that says it can zoom");
            assert.deepEqual(prePaint(html, 1200, 720, "2", { supports: () => false }), [], "and at 100% in one that cannot, as the stylesheet shows it");
        });

        it("draws an unknown style as classic, never putting its name in the page's class", () => {
            const html = createBrowserRunnerHtml("browser", "constructor" as any);

            assert.equal(shellTag(html), "<div id=\"appShell\" class=\"app-shell style-classic\" tabindex=\"-1\">");
            assert.includes(html, ".style-classic {", "with classic's colours");
            assert.equal(html.indexOf("function Object"), -1, "never an inherited property's text");
            assert.includes(createFsDirListingHtml("x\" onload=\"y" as any, "", []), "<div class=\"app-shell style-classic\" tabindex=\"-1\" autofocus>");
        });

        it("restyles nothing outside the app shell: each rule for an element of any kind, or a theme's attribute, names it", () => {
            const css = createBrowserRunnerHtml("browser", "classic");
            const selectors = _selectors(_styleOf(css));

            [ ":where(.app-shell, .app-shell *)", ":where(.app-shell) button", ":where(.app-shell) input", ":where(.app-shell) select",
                ":where(.app-shell)[data-theme=\"dim\"]", ":where(.app-shell)[data-vision=\"colorblind\"]" ].forEach((selector) => {
                assert.includes(selectors, selector);
            });
            assert.isTrue(selectors.length > 200, "every rule read, those in @media and @supports included: " + selectors.length);

            // A selector whose first part has no class or id of the page's own: an element of any kind,
            // or an attribute, anywhere in the document
            const unscoped = selectors.filter((selector) => !/^:where\(\.app-shell/.test(selector) && !/[.#]/.test(_firstCompound(selector)));
            assert.deepEqual(unscoped, [ "html", "body" ], "only the reset of the window's own margin, which the shell fills");
            assert.includes(_styleOf(css), "html, body { margin: 0; padding: 0; }", "and that sets nothing else");
        });

        it("reads the selectors of every rule, nested or not, as the scope check above relies on", () => {
            assert.deepEqual(_selectors([
                "/* a { } */ a, b > c { x: 1; }",
                "@media (min-width: 1px) { [data-x] { y: 2 } :where(.p, .q) d { z: 3; } }",
                "@supports not (zoom: 1) { @media print { e { } } }",
                "@keyframes spin { from { a: 1 } 50% { a: 2 } to { a: 3 } }"
            ].join("\n")), [ "a", "b > c", "[data-x]", ":where(.p, .q) d", "e" ], "a step of a keyframes is no selector");
            assert.equal(_firstCompound(":where(.p, .q) d"), ":where(.p, .q)");
            assert.equal(_firstCompound("button.ghost:hover > span"), "button.ghost:hover");
        });

        it("makes the app shell what scrolls, its scrollbar following its theme, and shows it at 100% where it cannot be zoomed", () => {
            const html = createBrowserRunnerHtml("browser", "classic");

            assert.isTrue(/\.app-shell \{[^}]*height: calc\(100dvh \/ var\(--ui-zoom, 1\)\);[^}]*overflow: auto;/.test(html), "as tall as the window, scrolling within it");
            assert.isTrue(/@supports not \(zoom: 1\) \{\s*\.app-shell \{\s*--ui-zoom: 1 !important;\s*\}\s*\.appearance-field\.appearance-zoom \{\s*display: none;/.test(html),
                "and offers no zoom where there is none -- two classes, to outrank .appearance-field's own display, which comes later");
            assert.isTrue(html.indexOf(".appearance-field {") > html.indexOf("@supports not (zoom: 1)"), "as it does");
            assert.isTrue(/<div id="appShell" class="app-shell [^"]*"[^>]* tabindex="-1">/.test(html), "a shell that takes focus, so the keys that scroll scroll it");
            assert.isTrue(/\.toolbar \{\s*position: sticky;[^}]*top: -14px;/.test(html), "and a toolbar that sticks at its edge, not inside its padding");
            assert.includes(html, "class=\"appearance-field appearance-zoom\"");
            assert.includes(html, "@media (forced-colors: active)", "with what forced colours would hide drawn in system colours");
        });

        it("layers the accessibility themes over the style, on whatever carries the style", () => {
            const html = createBrowserRunnerHtml("browser", "classic");

            assert.isTrue(html.indexOf(".style-classic {") < html.indexOf("[data-theme=\"dim\"] {"), "after the style, so they win");
            assert.includes(html, "[data-vision=\"colorblind\"][data-scheme=\"dark\"] {", "the dark color-blind colours follow any dark theme");
            assert.deepEqual(_selectors(_styleOf(html)).filter((selector) => /(^|[\s>+~(,])body\b/.test(selector)), [ "body" ], "no rule styles the body but the margin reset");
        });

        it("zooms only the page's own controls, results and log, and fits its compact layout to the zoom", () => {
            const html = createBrowserRunnerHtml("browser", "slate");

            assert.isTrue(/\.app-shell \{\s*zoom: var\(--ui-zoom, 1\);/.test(html), "the app shell follows its own --ui-zoom");
            assert.isTrue(/\n  <div id="testFrameContainer"/.test(html), "the tests' frame is the body's own child, outside the app shell");
            assert.includes(html, "max-height: calc(100vh / var(--ui-zoom, 1) - 80px)", "a viewport unit inside the zoom is kept to the window");
            assert.includes(html, "min-width: calc(320px / var(--ui-zoom, 1))", "so is the page's own smallest width, so a zoomed phone keeps ⋮ on screen");
            assert.includes(html, ".app-shell.layout-narrow .toolbar {");
            assert.includes(html, ".app-shell.layout-short .toolbar {");
            assert.isFalse(/@media \((max|min)-(width|height)/.test(html), "no media query measures the window alone");
        });

        it("draws a directory listing in the same theme, on its own app shell", () => {
            const html = createFsDirListingHtml("slate", "", [], undefined, { scheme: "dim", vision: "colorblind", zoom: 150 });

            assert.includes(html, "<div class=\"app-shell style-slate\" data-theme=\"dim\" data-scheme=\"dark\" data-vision=\"colorblind\" style=\"--ui-zoom: 1.5\" tabindex=\"-1\" autofocus>",
                "a shell that takes focus as the page opens, so the keys that scroll scroll it");
            assert.includes(html, "<body>\n");
            assert.includes(html, "[data-theme=\"dim\"] {", "with the themes' rules");
            assert.includes(createFsDirListingHtml("classic", "src", []), "<div class=\"app-shell style-classic\" tabindex=\"-1\" autofocus>");
        });

        it("links each file and folder by its name percent-encoded, so every name is that file and no other site", () => {
            const html = createFsDirListingHtml("classic", "a b/50%", [
                { name: "a#b.ts", isDir: false, size: 1 },
                { name: "\\evil.example", isDir: false, size: 1 },
                { name: "sub?x", isDir: true }
            ] as any);

            assert.includes(html, "<a href=\"/a%20b/50%25/a%23b.ts\">a#b.ts</a>");
            assert.includes(html, "<a href=\"/a%20b/50%25/%5Cevil.example\">\\evil.example</a>", "never \"/\\host\", which a browser reads as another site");
            assert.includes(html, "<a href=\"/a%20b/50%25/sub%3Fx/\">sub?x</a>");
            assert.includes(html, "<a href=\"/a%20b/\">..</a>", "its parent");
            assert.includes(html, " / <a href=\"/a%20b/\">a b</a>", "and the way back up");
        });

        it("declares its language, a way past the controls, and names its regions", () => {
            const html = createBrowserRunnerHtml("browser", "classic");

            assert.includes(html, "<html lang=\"en\">");
            assert.includes(html, "<a id=\"skipLink\" class=\"skip-link\" href=\"#results\">Skip to the results</a>");
            assert.includes(html, "<main class=\"results-main\" aria-label=\"Test results\">");
            assert.includes(html, "<section class=\"controls\" aria-label=\"Run controls\">");
            assert.includes(html, "<div class=\"status-row\" role=\"region\" aria-label=\"Run status\">");
            assert.includes(html, "<section aria-labelledby=\"logPanelTitle\">");
            assert.includes(html, "<summary id=\"logPanelTitle\">Runner Log</summary>");
            assert.includes(html, "id=\"logs\" role=\"log\" aria-live=\"off\" aria-label=\"Runner log\" tabindex=\"0\"");
            assert.includes(html, "id=\"scopeSelectList\" class=\"autocomplete-list\" role=\"listbox\" aria-label=\"Suites and tests\"");
            assert.includes(createFsDirListingHtml("classic", "", []), "<html lang=\"en\">", "as does a directory listing");
        });

        it("offers the server's file listing and its help from the actions menu, each in a new tab", () => {
            const html = createBrowserRunnerHtml("browser", "classic");
            const menu = html.substring(html.indexOf("<div id=\"actionsMenu\""), html.indexOf("id=\"finishBtn\""));

            assert.includes(menu, "<a id=\"filesItem\" class=\"menu-item\" href=\"/\" target=\"_blank\" rel=\"noopener\" role=\"menuitem\" tabindex=\"-1\"");
            assert.includes(menu, "<a id=\"helpItem\" class=\"menu-item\" href=\"/__tripwire__/help\" target=\"_blank\" rel=\"noopener\" role=\"menuitem\" tabindex=\"-1\"");
            assert.includes(menu, ">Server Files<span class=\"sr-only\"> (opens in a new tab)</span>", "saying so to a screen reader");
            assert.includes(menu, ">Help<span class=\"sr-only\"> (opens in a new tab)</span><span class=\"menu-hint\" aria-hidden=\"true\">&#8599;</span></a>",
                "and with an arrow to everyone else");
            assert.includes(html, "a.menu-item {", "drawn as the menu's button entries are");
        });
    });

    describe("createTestFrameHtml", () => {
        it("creates the module registry with no prototype, before the module scripts that fill it load", () => {
            const html = createTestFrameHtml("browser", "classic", [ "/test/a.js" ]);
            const start = html.indexOf("<script>") + "<script>".length;
            const end = html.indexOf("</script>", start);
            const win: any = { addEventListener: () => {} };

            vm.runInNewContext(html.substring(start, end), { window: win });
            win.__tripwireDefine__("__proto__", "the factory");

            assert.isNull(objGetPrototypeOf(win.__tripwireModules__), "the registry has no prototype");
            assert.isTrue(objHasOwnProperty(win.__tripwireModules__, "__proto__"), "so an id is an entry, rather than the registry's prototype");
            assert.isTrue(html.indexOf("<script src=\"/test/a.js\" defer></script>") > end, "the module scripts load after it");
        });
    });

    describe("createHelpHtml", () => {
        it("draws the server's help from its Markdown, in the listing's theme, on its own app shell", () => {
            const html = createHelpHtml("slate", { scheme: "dim", vision: "colorblind", zoom: 150 });

            assert.includes(html, "<html lang=\"en\">");
            assert.includes(html, "<title>Tripwire server help</title>", "titled by the Markdown's own heading");
            assert.includes(html, "<div class=\"app-shell style-slate\" data-theme=\"dim\" data-scheme=\"dark\" data-vision=\"colorblind\" style=\"--ui-zoom: 1.5\" tabindex=\"-1\" autofocus>",
                "a shell that takes focus as the page opens, so the keys that scroll scroll it");
            assert.includes(html, "[data-theme=\"dim\"] {", "with the themes' rules");
            assert.includes(html, ".help-content table {", "and its own");
            assert.includes(html, "<nav class=\"help-nav\" aria-label=\"Server\"><a href=\"/\">Server files</a></nav>", "a way to the files");
            assert.includes(html, "<main class=\"results-tree help-content\">\n<h1 id=\"tripwire-server-help\">Tripwire server help</h1>");
            assert.includes(html, "<h2 id=\"apis\">APIs</h2>");
            assert.includes(html, "<td><code>/api/ui-settings</code></td>");
            assert.isFalse(/<script|\son[a-z]+=/i.test(html), "and no script of any kind");
            assert.includes(createHelpHtml("x\" onload=\"y" as any), "<div class=\"app-shell style-classic\" tabindex=\"-1\" autofocus>", "an unknown style is classic");
        });

        it("has each of its own links to a heading land on one", () => {
            const html = createHelpHtml("classic");
            const ids: string[] = [];
            html.replace(/<h[1-6] id="([^"]+)"/g, (match: string, id: string) => {
                ids.push(id);
                return match;
            });

            const anchors: string[] = [];
            html.replace(/href="#([^"]*)"/g, (match: string, id: string) => {
                anchors.push(id);
                return match;
            });

            assert.isTrue(anchors.length > 0, "it links to its own sections");
            anchors.forEach((anchor) => {
                assert.isTrue(ids.indexOf(anchor) !== -1, "#" + anchor + " is one of its headings: " + ids.join(", "));
            });
        });
    });
});
