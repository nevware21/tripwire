/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

/*
 * These imports are resolved at bundle time by the Rollup inlineText plugin,
 * which embeds the file contents as string constants. No runtime fs access required.
 * DO NOT replace with runtime fs.readFileSync — the bundled ux.js has no access
 * to the source/build resource paths at runtime.
 */
import htmlTemplate from "../resources/templates/runner.html";
import frameHtmlTemplate from "../resources/templates/frame.html";
import cssBase from "../resources/styles/base.css";
import cssClassic from "../resources/styles/classic.css";
import cssSlate from "../resources/styles/slate.css";
import cssThemes from "../resources/styles/themes.css";
import serverHelpMarkdown from "../resources/help/server-help.md";
import { TestTarget } from "@nevware21/tripwire";
import { arrMap, asString, encodeAsHtml, mathFloor, objHasOwnProperty, strSplit } from "@nevware21/ts-utils";
import { BrowserUiStyle } from "../../types/BrowserUiStyle";
import { IBrowserUiTheme } from "../../types/BrowserUiTheme";
import { IFsEntry } from "../../interfaces/IFsEntry";
import {
    BROWSER_NARROW_WIDTH, BROWSER_SHORT_HEIGHT, BROWSER_ZOOM_MAX, BROWSER_ZOOM_MIN, findBrowserTheme, mergeBrowserThemes
} from "../../../shared/browserTheme";
import { markdownTitle, renderMarkdown } from "./markdown";

const _cssMap: Record<string, string> = {
    "classic": cssClassic,
    "slate": cssSlate
};

/** `style` when it is one of the styles there are, and otherwise classic -- never another word in the page's class. */
function _knownStyle(style: string): string {
    return objHasOwnProperty(_cssMap, style) ? style : "classic";
}

export function createTestFrameHtml(target: TestTarget, _style: BrowserUiStyle, moduleScriptUrls: string[]): string {
    const scriptUrl = "/__tripwire__/runner-client.js";
    const moduleScripts = (moduleScriptUrls || [])
        .map((url) => "  <script src=\"" + encodeAsHtml(url) + "\" defer></script>")
        .join("\n");

    return frameHtmlTemplate
        .replace(/__FRAME_TARGET__/g, target)
        .replace(/__FRAME_MODULE_SCRIPTS__/g, moduleScripts)
        .replace(/__FRAME_SCRIPT_URL__/g, scriptUrl);
}

/**
 * The app shell attributes that draw a page in `theme`: its theme with whether that is dark, its
 * color vision setting and its zoom. Only what the page knows is written -- a theme it has, a zoom
 * in range -- as a custom provider or caller may pass anything.
 */
function _drawnAttrs(theme: IBrowserUiTheme | undefined): string {
    const attrs: string[] = [];
    const info = findBrowserTheme(theme ? theme.scheme : undefined);
    if (info && info.id !== "system") {
        attrs.push("data-theme=\"" + info.id + "\"", "data-scheme=\"" + (info.dark ? "dark" : "light") + "\"");
    }

    if (theme && theme.vision === "colorblind") {
        attrs.push("data-vision=\"colorblind\"");
    }

    const zoom = theme ? +theme.zoom : NaN;
    if (zoom >= BROWSER_ZOOM_MIN && zoom <= BROWSER_ZOOM_MAX && zoom !== 100 && mathFloor(zoom) === zoom) {
        attrs.push("style=\"--ui-zoom: " + (zoom / 100) + "\"");
    }

    return attrs.length ? " " + attrs.join(" ") : "";
}

/**
 * The app shell attributes for a run's `theme` with the project's Appearance `chosen` over it: the
 * run's value for each part (data-default-*, which the panel's Reset goes back to), then the page as
 * it is drawn (see {@link _drawnAttrs}).
 */
function _themeAttrs(theme: IBrowserUiTheme | undefined, chosen: IBrowserUiTheme | undefined): string {
    const parts: Array<[ keyof IBrowserUiTheme, string ]> = [
        [ "scheme", "data-default-theme" ],
        [ "vision", "data-default-vision" ],
        [ "zoom", "data-default-zoom" ]
    ];

    return parts.map((part) => {
        const value = theme ? theme[part[0]] : undefined;
        return value ? " " + part[1] + "=\"" + encodeAsHtml(asString(value)) + "\"" : "";
    }).join("") + _drawnAttrs(mergeBrowserThemes(theme, chosen));
}

/**
 * The interactive runner page for `target`, drawn in the run's `theme` (its --browser-theme over its
 * config files) with the project's Appearance `chosen` over it, both set on the page's app shell by
 * the server so the page never paints in the wrong one first.
 */
export function createBrowserRunnerHtml(target: TestTarget, style: BrowserUiStyle, theme?: IBrowserUiTheme, chosen?: IBrowserUiTheme): string {
    const title = target === "worker" ? "Tripwire Worker Runner" : "Tripwire Browser Runner";
    // The page fills in the server and the test count once it knows them (client.ts's _updateAppMeta)
    const description = target === "worker" ? "Worker target" : "Browser target";
    const scriptUrl = "/__tripwire__/runner-client.js";
    const styleClassName = "style-" + _knownStyle(style);

    const cssStyle = _cssMap[_knownStyle(style)];
    // The themes come last: each overrides the style's colours
    const css = cssBase + "\n\n" + cssStyle + "\n\n" + cssThemes;

    return htmlTemplate
        .replace(/__RUNNER_TITLE__/g, title)
        .replace(/__RUNNER_DESCRIPTION__/g, description)
        .replace(/__RUNNER_STYLE_CLASS__/g, styleClassName)
        .replace(/__RUNNER_TARGET__/g, target)
        .replace(/__RUNNER_THEME_ATTRS__/g, _themeAttrs(theme, chosen))
        .replace(/__RUNNER_NARROW_WIDTH__/g, asString(BROWSER_NARROW_WIDTH))
        .replace(/__RUNNER_SHORT_HEIGHT__/g, asString(BROWSER_SHORT_HEIGHT))
        .replace(/__RUNNER_CSS__/g, css)
        .replace(/__RUNNER_SCRIPT_URL__/g, scriptUrl);
}

function _formatSize(bytes: number): string {
    if (bytes < 1024) {
        return bytes + " B";
    }
    if (bytes < 1024 * 1024) {
        return (bytes / 1024).toFixed(1) + " KB";
    }
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

/**
 * `path` -- a folder or file under the server root, as the file system names it -- as a link's URL: each
 * name percent-encoded, so `a#b.ts` or `50%.txt` is that file, and a name such as `\host` no other site.
 */
function _pathHref(path: string): string {
    return arrMap(strSplit(path, "/"), function(name) {
        return encodeURIComponent(name);
    }).join("/");
}

function _buildBreadcrumb(relativePath: string): string {
    const parts = relativePath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
    let html = "<nav class=\"fs-breadcrumb\">";
    html += "<a href=\"/\">/</a>";
    let accumulated = "";
    for (let i = 0; i < parts.length; i++) {
        accumulated += "/" + parts[i];
        if (i < parts.length - 1) {
            html += " / <a href=\"" + encodeAsHtml(_pathHref(accumulated)) + "/\">" + encodeAsHtml(parts[i]) + "</a>";
        } else {
            html += " / <span>" + encodeAsHtml(parts[i]) + "</span>";
        }
    }
    html += "</nav>";
    return html;
}

/**
 * Generates a styled HTML page listing the contents of a directory, suitable for serving as
 * the response to a request the server's root-level filesystem fallback is handling (there is
 * no dedicated `/fs/...` route -- see `IServerContext.fsRoot`'s doc comment).
 *
 * The page reuses the same base CSS, theme variables (classic / slate) and themes as the
 * browser runner UI for a consistent look.
 *
 * @param style       - The UI style to apply (`"classic"` or `"slate"`).
 * @param relativePath - The path relative to fsRoot being listed (e.g. `"src/utils"`).
 * @param entries      - The directory entries to display.
 * @param extraHtml    - Optional extra HTML rendered between the header and the entries
 * table (eg. the root ("/") listing's runner shortcut links).
 * @param theme        - The theme to draw it in: the run's, with the project's Appearance
 * choices over it, as the runner page is drawn.
 * @returns A complete HTML document string.
 */
export function createFsDirListingHtml(style: BrowserUiStyle, relativePath: string, entries: IFsEntry[], extraHtml?: string, theme?: IBrowserUiTheme): string {
    const css = [
        ".fs-breadcrumb { margin-bottom: 10px; font-size: 0.9rem; color: var(--muted); }",
        ".fs-breadcrumb a { color: var(--accent); text-decoration: none; }",
        ".fs-breadcrumb a:hover { text-decoration: underline; }",
        ".fs-table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }",
        ".fs-table th { text-align: left; padding: 6px 10px; border-bottom: 2px solid var(--border); color: var(--muted); font-weight: 600; }",
        ".fs-table td { padding: 5px 10px; border-bottom: 1px solid var(--border-subtle); }",
        ".fs-table tr:last-child td { border-bottom: none; }",
        ".fs-table tr:hover td { background: var(--state-running-bg); }",
        ".fs-icon { margin-right: 6px; }",
        ".fs-name a { color: var(--accent); text-decoration: none; }",
        ".fs-name a:hover { text-decoration: underline; }",
        ".fs-size { color: var(--muted); text-align: right; white-space: nowrap; }",
        ".fs-modified { color: var(--muted); white-space: nowrap; font-size: 0.8rem; }",
        ".fs-shortcuts { list-style: none; margin: 0 0 16px; padding: 0; font-size: 0.9rem; }",
        ".fs-shortcuts li { margin: 4px 0; }",
        ".fs-shortcuts a { color: var(--accent); text-decoration: none; font-weight: 600; }",
        ".fs-shortcuts a:hover { text-decoration: underline; }",
        ".fs-shortcuts .fs-shortcut-desc { color: var(--muted); }"
    ].join("\n");

    const normalizedPath = ("/" + relativePath).replace(/\/+/g, "/").replace(/\/$/, "") || "/";
    const displayPath = normalizedPath === "/" ? "/" : normalizedPath + "/";
    const breadcrumb = _buildBreadcrumb(relativePath);

    // Sort: directories first, then files, both alphabetically
    const sorted = entries.slice().sort((a, b) => {
        if (a.isDir !== b.isDir) {
            return a.isDir ? -1 : 1;
        }
        return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });

    let rows = "";

    // Parent directory link (shown when not at root)
    if (normalizedPath !== "/") {
        const parentPath = normalizedPath.substring(0, normalizedPath.lastIndexOf("/")) || "/";
        const parentHref = (parentPath === "/" ? "/" : parentPath + "/");
        rows += "<tr>";
        rows += "<td class=\"fs-name\"><span class=\"fs-icon\">&#128193;</span><a href=\"" + encodeAsHtml(_pathHref(parentHref)) + "\">..</a></td>";
        rows += "<td class=\"fs-size\">—</td>";
        rows += "<td class=\"fs-modified\"></td>";
        rows += "</tr>";
    }

    for (let i = 0; i < sorted.length; i++) {
        const entry = sorted[i];
        const entryRelPath = (normalizedPath === "/" ? "" : normalizedPath) + "/" + entry.name;
        const href = entryRelPath + (entry.isDir ? "/" : "");
        const icon = entry.isDir ? "&#128193;" : "&#128196;";
        const sizeCell = entry.isDir ? "—" : (entry.size !== undefined ? _formatSize(entry.size) : "—");
        const modCell = entry.modified ? entry.modified.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC") : "";

        rows += "<tr>";
        rows += "<td class=\"fs-name\"><span class=\"fs-icon\">" + icon + "</span><a href=\"" + encodeAsHtml(_pathHref(href)) + "\">" + encodeAsHtml(entry.name) + "</a></td>";
        rows += "<td class=\"fs-size\">" + sizeCell + "</td>";
        rows += "<td class=\"fs-modified\">" + encodeAsHtml(modCell) + "</td>";
        rows += "</tr>";
    }

    return _serverPageHtml(style, theme, "Index of " + displayPath, css,
        "    <header class=\"app-header\">\n" +
        "      <h1>Index of " + encodeAsHtml(displayPath) + "</h1>\n" +
        "    </header>\n" +
        "    " + breadcrumb + "\n" +
        (extraHtml ? "    " + extraHtml + "\n" : "") +
        "    <div class=\"results-tree\">\n" +
        "      <table class=\"fs-table\">\n" +
        "        <thead><tr><th>Name</th><th>Size</th><th>Modified</th></tr></thead>\n" +
        "        <tbody>" + rows + "</tbody>\n" +
        "      </table>\n" +
        "    </div>\n");
}

/**
 * A page of the server's own -- a folder's listing, the help -- in the runner page's style and
 * `theme`: its app shell takes focus as the page opens, so the keys that scroll scroll it. `title`
 * is text; `css` and `body` are the page's own rules and its HTML, already escaped.
 */
function _serverPageHtml(style: BrowserUiStyle, theme: IBrowserUiTheme | undefined, title: string, css: string, body: string): string {
    const styleClass = "style-" + _knownStyle(style);

    return "<!doctype html>\n<html lang=\"en\">\n<head>\n" +
        "  <meta charset=\"utf-8\" />\n" +
        "  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n" +
        "  <title>" + encodeAsHtml(title) + "</title>\n" +
        "  <style>\n" + cssBase + "\n\n" + _cssMap[_knownStyle(style)] + "\n\n" + cssThemes + "\n\n" + css + "\n  </style>\n" +
        "</head>\n" +
        "<body>\n" +
        "  <div class=\"app-shell " + encodeAsHtml(styleClass) + "\"" + _drawnAttrs(theme) + " tabindex=\"-1\" autofocus>\n" +
        body +
        "  </div>\n" +
        "</body>\n</html>";
}

/** The help page's own rules: the rendered Markdown, in the theme's colors. */
const _HELP_CSS = [
    ".help-nav { margin-bottom: 10px; font-size: 0.9rem; }",
    ".help-nav a, .help-content a { color: var(--accent); }",
    ".help-content { max-width: 960px; padding: 4px 18px 18px; font-size: 0.92rem; overflow-wrap: anywhere; }",
    ".help-content h1 { font-size: 1.5rem; margin: 12px 0 8px; }",
    ".help-content h2 { font-size: 1.15rem; margin: 22px 0 8px; padding-bottom: 4px; border-bottom: 1px solid var(--border); }",
    ".help-content h3, .help-content h4, .help-content h5, .help-content h6 { font-size: 1rem; margin: 16px 0 6px; }",
    ".help-content p, .help-content ul, .help-content ol, .help-content blockquote, .help-content pre, .help-content .table-scroll { margin: 0 0 12px; }",
    ".help-content ul, .help-content ol { padding-left: 24px; }",
    ".help-content li { margin: 3px 0; }",
    ".help-content code { font-family: Consolas, \"Courier New\", monospace; font-size: 0.9em; padding: 1px 4px; border-radius: 4px; background: var(--state-running-bg); }",
    ".help-content pre { padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--state-running-bg); overflow-x: auto; }",
    ".help-content pre code { padding: 0; background: none; }",
    ".help-content blockquote { padding: 2px 14px; border-left: 3px solid var(--border); color: var(--muted); }",
    ".help-content hr { border: none; border-top: 1px solid var(--border); margin: 18px 0; }",
    // As wide as it needs up to the page's width, wrapping its text at spaces, and scrolling in its box
    // when even that is too wide (a phone) -- never breaking a word or a path in two. The box scrolls,
    // not the table: a table made a scrolling block is no longer a table to some screen readers
    ".help-content .table-scroll { max-width: 100%; overflow-x: auto; }",
    ".help-content table { border-collapse: collapse; width: max-content; max-width: 100%; }",
    ".help-content th, .help-content td { overflow-wrap: normal; }",
    ".help-content th { text-align: left; padding: 6px 10px; border-bottom: 2px solid var(--border); color: var(--muted); font-weight: 600; }",
    ".help-content td { padding: 5px 10px; border-bottom: 1px solid var(--border-subtle); vertical-align: top; }",
    ".help-content tr:last-child td { border-bottom: none; }"
].join("\n");

/**
 * The server's help page: what the server serves and how, from the Markdown the runner ships
 * (resources/help/server-help.md), drawn in the runner page's style and `theme` -- the run's, with
 * the project's Appearance choices over it, as the listing is.
 *
 * @param style - The UI style to apply (`"classic"` or `"slate"`).
 * @param theme - The theme to draw it in.
 * @returns A complete HTML document string.
 */
export function createHelpHtml(style: BrowserUiStyle, theme?: IBrowserUiTheme): string {
    return _serverPageHtml(style, theme, markdownTitle(serverHelpMarkdown) || "Tripwire server help", _HELP_CSS,
        "    <nav class=\"help-nav\" aria-label=\"Server\"><a href=\"/\">Server files</a></nav>\n" +
        "    <main class=\"results-tree help-content\">\n" +
        renderMarkdown(serverHelpMarkdown) + "\n" +
        "    </main>\n");
}
