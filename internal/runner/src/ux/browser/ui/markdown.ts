/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import {
    arrEvery, arrIndexOf, arrMap, arrSlice, asString, encodeAsHtml, objCreate, objHasOwnProperty, strIndexOf, strLower, strReplace, strSplit,
    strSubstring, strTrim
} from "@nevware21/ts-utils";

/*
 * A small Markdown renderer for the server's own pages (the help page): the Markdown the runner ships,
 * not a project's or a user's. It draws the parts of Markdown that text uses -- headings, paragraphs,
 * lists (nested by indentation), fenced code, block quotes, rules and pipe tables, and inline code,
 * strong, emphasis, strikethrough and links -- and nothing else.
 *
 * Every piece of text is HTML-escaped: raw HTML in the Markdown is shown as text, never parsed, and a
 * link is drawn only to a relative URL, a fragment, or an http(s) or mailto one -- any other scheme
 * (javascript:, data:) is drawn as the link's text alone.
 */

// A fence opening or closing a code block, and the language named after an opening one
const _FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
// A heading's hashes, and the rest of its line: its text, and any closing hashes
const _HEADING = /^ {0,3}(#{1,6})(?=[ \t]|$)(.*)$/;
const _QUOTE = /^ {0,3}>\s?(.*)$/;
// A list item: its indent, its marker, and the space after it
const _LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+|$)(.*)$/;
// The punctuation a backslash escapes
const _PUNCTUATION = /^[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]$/;
const _AUTOLINK = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i;
// The marker either side of the placeholders inline rendering leaves for what it has already drawn
const _MARK = String.fromCharCode(0);
// The byte order mark an editor may have saved at the front of the file
const _BOM = 0xFEFF;

/**
 * `href` when it is safe to link to -- relative, a fragment, http(s) or mailto -- and otherwise null.
 * @internal
 */
export function _safeHref(href: string): string | null {
    // A browser drops spaces and control characters around a URL, and tabs and line breaks in it,
    // before reading its scheme -- " javascript:" is "javascript:" -- so a link holding any is none
    for (let at = 0; at < href.length; at++) {
        const code = href.charCodeAt(at);
        if (code <= 0x20 || code === 0x7F) {
            return null;
        }
    }

    // ... and reads "\" as "/" in a web URL: "/\host" is "//host"
    const url = strReplace(href, /\\/g, "/");
    const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(url);
    if (scheme) {
        const name = strLower(scheme[1]);
        return name === "http" || name === "https" || name === "mailto" ? href : null;
    }

    // No scheme: relative, or a fragment -- but not a "//host" one, which is another site's
    return strSubstring(url, 0, 2) === "//" ? null : href;
}

/** Text with Markdown's backslash escapes taken out, for a link's href and title. */
function _unescape(value: string): string {
    return strReplace(value, /\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "$1");
}

/** The index of the first character from `at` that is not a space, a tab or a line break. */
function _skipSpace(source: string, at: number): number {
    while (at < source.length && /[ \t\n]/.test(source.charAt(at))) {
        at++;
    }

    return at;
}

/**
 * The link at `at` in `source` -- `[text](href "title")` -- and where it ends, or null when there is
 * none there. The text runs to the bracket closing the one it opens with, past escaped and nested
 * ones; the href to a space or the parenthesis closing the link, keeping balanced ones (`/w(1)`), or
 * is `<one in angle brackets>`; the title is in double quotes.
 */
function _parseLink(source: string, at: number): { text: string, href: string, title?: string, end: number } | null {
    let depth = 0;
    let pos = at;
    for (; pos < source.length; pos++) {
        const ch = source.charAt(pos);
        if (ch === "\\") {
            pos++;
        } else if (ch === "[") {
            depth++;
        } else if (ch === "]" && --depth === 0) {
            break;
        }
    }

    if (pos >= source.length || source.charAt(pos + 1) !== "(") {
        return null;
    }

    const text = strSubstring(source, at + 1, pos);
    pos = _skipSpace(source, pos + 2);
    const angled = source.charAt(pos) === "<";
    const hrefStart = angled ? pos + 1 : pos;
    let parens = 0;
    for (pos = hrefStart; pos < source.length; pos++) {
        const ch = source.charAt(pos);
        if (angled ? (ch === ">" || ch === "<" || ch === "\n") : /\s/.test(ch)) {
            break;
        }

        if (ch === "\\") {
            pos++;
        } else if (!angled && ch === "(") {
            parens++;
        } else if (!angled && ch === ")") {
            if (!parens) {
                break;
            }

            parens--;
        }
    }

    const href = strSubstring(source, hrefStart, pos);
    if (angled) {
        if (source.charAt(pos) !== ">") {
            return null;
        }

        pos++;
    }

    let title: string | undefined;
    const afterHref = _skipSpace(source, pos);
    if (afterHref > pos && source.charAt(afterHref) === "\"") {
        let end = afterHref + 1;
        while (end < source.length && source.charAt(end) !== "\"") {
            end += source.charAt(end) === "\\" ? 2 : 1;
        }

        if (end >= source.length) {
            return null;
        }

        title = strSubstring(source, afterHref + 1, end);
        pos = end + 1;
    }

    pos = _skipSpace(source, pos);

    return source.charAt(pos) === ")" ? { text: text, href: href, title: title, end: pos + 1 } : null;
}

/**
 * Inline Markdown as HTML. What is drawn first -- code, escapes and links, which emphasis must not
 * reach into -- is put aside as a placeholder, the rest is escaped and its emphasis drawn, and then
 * the placeholders are put back.
 */
function _renderInline(text: string, inLink?: boolean): string {
    const drawn: string[] = [];
    let buffer = "";

    function put(html: string) {
        buffer += _MARK + drawn.length + _MARK;
        drawn.push(html);
    }

    const source = strSplit(text, _MARK).join("");
    let lp = 0;
    while (lp < source.length) {
        const ch = source.charAt(lp);
        if (ch === "\\" && _PUNCTUATION.test(source.charAt(lp + 1))) {
            put(encodeAsHtml(source.charAt(lp + 1)));
            lp += 2;
            continue;
        }

        if (ch === "`") {
            let run = 1;
            while (source.charAt(lp + run) === "`") {
                run++;
            }

            const fence = strSubstring(source, lp, lp + run);
            // The closing run is the next of exactly as many backticks: a longer or a shorter one, all of
            // it, is part of the code
            let close = -1;
            let at = strIndexOf(source, "`", lp + run);
            while (at !== -1) {
                let length = 1;
                while (source.charAt(at + length) === "`") {
                    length++;
                }

                if (length === run) {
                    close = at;
                    break;
                }

                at = strIndexOf(source, "`", at + length);
            }

            if (close !== -1) {
                let code = strReplace(strSubstring(source, lp + run, close), /\n/g, " ");
                if (code.length > 2 && code.charAt(0) === " " && code.charAt(code.length - 1) === " " && strTrim(code)) {
                    code = strSubstring(code, 1, code.length - 1);
                }

                put("<code>" + encodeAsHtml(code) + "</code>");
                lp = close + run;
            } else {
                buffer += fence;
                lp += run;
            }

            continue;
        }

        if (ch === "[" && !inLink) {
            const link = _parseLink(source, lp);
            if (link) {
                const href = _safeHref(_unescape(link.href));
                const inner = _renderInline(link.text, true);
                if (href === null) {
                    put(inner);
                } else {
                    const title = link.title !== undefined ? " title=\"" + encodeAsHtml(_unescape(link.title)) + "\"" : "";
                    const external = /^https?:/i.test(href) ? " rel=\"noopener noreferrer\"" : "";
                    put("<a href=\"" + encodeAsHtml(href) + "\"" + title + external + ">" + inner + "</a>");
                }

                lp = link.end;
                continue;
            }
        }

        if (ch === "<" && !inLink) {
            const auto = _AUTOLINK.exec(strSubstring(source, lp));
            if (auto) {
                put("<a href=\"" + encodeAsHtml(auto[1]) + "\" rel=\"noopener noreferrer\">" + encodeAsHtml(auto[1]) + "</a>");
                lp += auto[0].length;
                continue;
            }
        }

        buffer += ch;
        lp++;
    }

    let html = encodeAsHtml(buffer);
    html = strReplace(html, /\*\*(?=[^\s*])([\s\S]*?[^\s*])\*\*/g, "<strong>$1</strong>");
    html = strReplace(html, /(^|[^A-Za-z0-9_])__(?=[^\s_])([\s\S]*?[^\s_])__(?![A-Za-z0-9_])/g, "$1<strong>$2</strong>");
    html = strReplace(html, /\*(?=[^\s*])([\s\S]*?[^\s*])\*/g, "<em>$1</em>");
    html = strReplace(html, /(^|[^A-Za-z0-9_])_(?=[^\s_])([\s\S]*?[^\s_])_(?![A-Za-z0-9_])/g, "$1<em>$2</em>");
    html = strReplace(html, /~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>");
    // A line ending in two spaces or a backslash breaks there
    html = strReplace(html, /(?: {2,}|\\)\n/g, "<br>\n");

    // Each placeholder's number lies between two markers, and the text none of them was in around them
    const parts = strSplit(html, _MARK);
    for (let part = 1; part < parts.length; part += 2) {
        parts[part] = drawn[+parts[part]];
    }

    return parts.join("");
}

/**
 * A heading's anchor, as GitHub makes one: lower case, spaces as hyphens, the rest of its punctuation
 * dropped.
 * @internal
 */
export function _slug(text: string): string {
    const plain = strReplace(strReplace(text, /\[([^\]]*)\]\([^)]*\)/g, "$1"), /[`*~]/g, "");

    // Letters and digits of any script, as GitHub keeps them ("über", "日本")
    return strReplace(strReplace(strLower(strTrim(plain)), /[^\p{L}\p{N} _-]/gu, ""), / /g, "-") || "section";
}

function _isBlank(line: string): boolean {
    return !strTrim(line);
}

/** A heading's text: the rest of its line, without the closing hashes it may have. */
function _headingText(heading: RegExpExecArray): string {
    return strTrim(strReplace(strTrim(heading[2]), /(^|[ \t])#+$/, ""));
}

/** Whether `line` is a rule: three or more of one of `*`, `-` or `_`, spaced as they may be. */
function _isRule(line: string): boolean {
    return _indentOf(line) <= 3 && /^(?:\*{3,}|-{3,}|_{3,})$/.test(strReplace(line, /[ \t]/g, ""));
}

function _indentOf(line: string): number {
    const indent = /^\s*/.exec(line);

    return indent ? strReplace(indent[0], /\t/g, "    ").length : 0;
}

/**
 * Whether `line` starts a block of its own, and so ends a paragraph running into it: a fence, a
 * heading, a rule, a quote, or a list -- one with text, starting at 1, as CommonMark has it, so that
 * a line beginning with a year or a sum (`2019. The year`), or a marker alone, is text as it reads.
 * Against a list item or a quote, cmark and GitHub take any list marker as a list; their loops test
 * for one as well.
 */
function _startsBlock(line: string): boolean {
    const item = _LIST_ITEM.exec(line);

    return _FENCE.test(line) || _HEADING.test(line) || _isRule(line) || _QUOTE.test(line) ||
        !!(item && item[4] && (item[2].length === 1 || /^1[.)]$/.test(item[2])));
}

/** The column a list item's text starts at: a line indented as far is inside the item. */
function _contentIndentOf(item: RegExpExecArray): number {
    return _indentOf(item[1]) + item[2].length + (item[3].length || 1);
}

/** A table row's cells: split at each `|` that is neither escaped nor in code, without the outer pipes. */
function _cells(row: string): string[] {
    const cells: string[] = [];
    let cell = "";
    let inCode = false;
    const text = strTrim(row);
    for (let lp = 0; lp < text.length; lp++) {
        const ch = text.charAt(lp);
        if (ch === "\\" && text.charAt(lp + 1) === "|") {
            // An escaped pipe is a pipe, in code too, as GitHub draws it; out of code the inline
            // escape takes the backslash away
            cell += inCode ? "|" : "\\|";
            lp++;
        } else if (ch === "`") {
            inCode = !inCode;
            cell += ch;
        } else if (ch === "|" && !inCode) {
            cells.push(cell);
            cell = "";
        } else {
            cell += ch;
        }
    }

    cells.push(cell);
    if (text.charAt(0) === "|") {
        cells.shift();
    }

    if (text.length > 1 && text.charAt(text.length - 1) === "|" && text.charAt(text.length - 2) !== "\\") {
        cells.pop();
    }

    return arrMap(cells, function(value) {
        return strTrim(value);
    });
}

/** Whether `line` is a table's delimiter row, of pipes and cells of hyphens: `| --- | :--: | --: |`. */
function _isDelimiterRow(line: string): boolean {
    return strIndexOf(line, "|") !== -1 && arrEvery(_cells(line), function(cell) {
        return /^:?-+:?$/.test(cell);
    });
}

/** The lines of `markdown`, whatever their endings, without a byte order mark at its front. */
function _lines(markdown: string): string[] {
    let text = asString(markdown || "");
    if (text.charCodeAt(0) === _BOM) {
        text = strSubstring(text, 1);
    }

    return strSplit(text, /\r\n|\r|\n/);
}

/** The anchors given out so far, so a second heading of the same name has one of its own. */
interface ISlugs {
    [slug: string]: number;
}

function _uniqueSlug(slugs: ISlugs, text: string): string {
    const slug = _slug(text);
    if (!objHasOwnProperty(slugs, slug)) {
        slugs[slug] = 0;
        return slug;
    }

    // The next number not yet given -- a heading of its own may hold one ("Foo 1" after two "Foo")
    let unique: string;
    do {
        slugs[slug]++;
        unique = slug + "-" + slugs[slug];
    } while (objHasOwnProperty(slugs, unique));

    slugs[unique] = 0;
    return unique;
}

/** The list whose first item is `first`, the match of `lines[start]`, and the line after it. */
function _renderList(lines: string[], start: number, first: RegExpExecArray, slugs: ISlugs): { html: string, next: number } {
    const ordered = /\d/.test(first[2]);
    const items: string[][] = [];
    let contentIndent = _contentIndentOf(first);
    let loose = false;
    let lp = start;

    // Whether `item` is this list's next: of its kind, and not so far in as to be inside the item
    // before it -- so `1. one` and ` 5. five` are one list, as cmark and GitHub have it
    function _isNext(item: RegExpExecArray): boolean {
        return /\d/.test(item[2]) === ordered && _indentOf(item[1]) < contentIndent;
    }

    while (lp < lines.length) {
        const line = lines[lp];
        if (_isBlank(line)) {
            // A blank line goes on with the list only when what follows is still in it
            let ahead = lp + 1;
            while (ahead < lines.length && _isBlank(lines[ahead])) {
                ahead++;
            }

            const nextItem = ahead < lines.length ? _LIST_ITEM.exec(lines[ahead]) : null;
            const continues = ahead < lines.length && ((nextItem && _isNext(nextItem)) || _indentOf(lines[ahead]) >= contentIndent);
            if (!continues) {
                break;
            }

            items[items.length - 1].push("");
            lp++;
            continue;
        }

        const item = _LIST_ITEM.exec(line);
        if (item && _isNext(item)) {
            if (items.length && items[items.length - 1].length && _isBlank(items[items.length - 1][items[items.length - 1].length - 1])) {
                loose = true;
            }

            contentIndent = _contentIndentOf(item);
            items.push([ item[4] ]);
        } else if (_indentOf(line) >= contentIndent) {
            items[items.length - 1].push(strSubstring(strReplace(line, /\t/g, "    "), contentIndent));
        } else if (item || _startsBlock(line)) {
            // A block of its own ends this list -- any list item among them, whatever its number: the
            // "from 1" rule of _startsBlock is for a paragraph's own lines, as cmark and GitHub have it
            break;
        } else {
            // A paragraph's lazy continuation, at any indent
            items[items.length - 1].push(strTrim(line));
        }

        lp++;
    }

    const html = arrMap(items, function(itemLines) {
        // Trailing blank lines belong to the gap before the next item, not to this one
        while (itemLines.length > 1 && _isBlank(itemLines[itemLines.length - 1])) {
            itemLines.pop();
        }

        let body: string;
        if (!loose && arrIndexOf(itemLines, "") === -1) {
            // A tight item: its first lines are its text, not a paragraph, and the rest its blocks
            let split = 1;
            while (split < itemLines.length && !_startsBlock(itemLines[split])) {
                split++;
            }

            body = _renderInline(arrSlice(itemLines, 0, split).join("\n")) + (split < itemLines.length ? "\n" + _renderBlocks(arrSlice(itemLines, split), slugs) : "");
        } else {
            body = _renderBlocks(itemLines, slugs);
        }

        return "<li>" + body + "</li>";
    }).join("\n");

    const tag = ordered ? "ol" : "ul";
    // The number before the marker's "." or ")"
    const number = ordered ? +strSubstring(first[2], 0, first[2].length - 1) : 1;

    return {
        html: "<" + tag + (number !== 1 ? " start=\"" + number + "\"" : "") + ">\n" + html + "\n</" + tag + ">",
        next: lp
    };
}

function _renderTable(lines: string[], start: number): { html: string, next: number } {
    const header = _cells(lines[start]);
    const aligns = arrMap(_cells(lines[start + 1]), function(cell) {
        const left = cell.charAt(0) === ":";
        const right = cell.charAt(cell.length - 1) === ":";
        return left && right ? "center" : right ? "right" : left ? "left" : "";
    });

    function row(cells: string[], tag: string): string {
        let html = "<tr>";
        for (let lp = 0; lp < header.length; lp++) {
            const align = aligns[lp] ? " style=\"text-align: " + aligns[lp] + "\"" : "";
            html += "<" + tag + align + ">" + _renderInline(cells[lp] || "") + "</" + tag + ">";
        }

        return html + "</tr>";
    }

    let body = "";
    let lp = start + 2;
    while (lp < lines.length && !_isBlank(lines[lp]) && strIndexOf(lines[lp], "|") !== -1) {
        body += row(_cells(lines[lp]), "td") + "\n";
        lp++;
    }

    return {
        // In a box of its own to scroll in when it is wider than the page: the table itself stays a
        // table to a screen reader, where one made to scroll on its own (display: block) may not
        html: "<div class=\"table-scroll\"><table>\n<thead>" + row(header, "th") + "</thead>\n" + (body ? "<tbody>\n" + body + "</tbody>\n" : "") +
            "</table></div>",
        next: lp
    };
}

function _renderBlocks(lines: string[], slugs: ISlugs): string {
    const out: string[] = [];
    let lp = 0;

    while (lp < lines.length) {
        const line = lines[lp];
        if (_isBlank(line)) {
            lp++;
            continue;
        }

        const fence = _FENCE.exec(line);
        if (fence) {
            const marker = fence[1];
            const code: string[] = [];
            lp++;
            while (lp < lines.length) {
                const close = _FENCE.exec(lines[lp]);
                if (close && close[1].charAt(0) === marker.charAt(0) && close[1].length >= marker.length && !close[2]) {
                    break;
                }

                code.push(lines[lp]);
                lp++;
            }

            lp++;
            const lang = fence[2] ? " class=\"language-" + encodeAsHtml(fence[2]) + "\"" : "";
            out.push("<pre><code" + lang + ">" + encodeAsHtml(code.join("\n")) + "</code></pre>");
            continue;
        }

        const heading = _HEADING.exec(line);
        if (heading) {
            const text = _headingText(heading);
            const level = heading[1].length;
            out.push("<h" + level + " id=\"" + encodeAsHtml(_uniqueSlug(slugs, text)) + "\">" + _renderInline(text) + "</h" + level + ">");
            lp++;
            continue;
        }

        if (_isRule(line)) {
            out.push("<hr>");
            lp++;
            continue;
        }

        if (_QUOTE.test(line)) {
            const quoted: string[] = [];
            while (lp < lines.length && !_isBlank(lines[lp])) {
                const quote = _QUOTE.exec(lines[lp]);
                if (!quote && (_LIST_ITEM.test(lines[lp]) || _startsBlock(lines[lp]))) {
                    // A heading, list (from any number, as against a list item), fence or rule of its
                    // own ends the quote; only a plain line without its ">" still belongs to the
                    // quote's paragraph
                    break;
                }

                quoted.push(quote ? quote[1] : lines[lp]);
                lp++;
            }

            out.push("<blockquote>\n" + _renderBlocks(quoted, slugs) + "\n</blockquote>");
            continue;
        }

        const listItem = _LIST_ITEM.exec(line);
        if (listItem) {
            const list = _renderList(lines, lp, listItem, slugs);
            out.push(list.html);
            lp = list.next;
            continue;
        }

        // A table: a row with a pipe, then a delimiter row of as many cells
        if (strIndexOf(line, "|") !== -1 && lp + 1 < lines.length && _isDelimiterRow(lines[lp + 1]) &&
                _cells(line).length === _cells(lines[lp + 1]).length) {
            const table = _renderTable(lines, lp);
            out.push(table.html);
            lp = table.next;
            continue;
        }

        const paragraph: string[] = [];
        while (lp < lines.length && !_isBlank(lines[lp]) && (!paragraph.length || !_startsBlock(lines[lp]))) {
            paragraph.push(strTrim(lines[lp]) + (/ {2,}$/.test(lines[lp]) ? "  " : ""));
            lp++;
        }

        out.push("<p>" + _renderInline(paragraph.join("\n")) + "</p>");
    }

    return out.join("\n");
}

/**
 * The HTML for `markdown`: the body of a page, with each heading given an `id` to link to. All of its
 * text is escaped, so it is safe to put in a page whatever the Markdown holds (see this file's
 * comment for what is drawn).
 */
export function renderMarkdown(markdown: string): string {
    const lines = _lines(markdown);

    // No prototype: a heading named "__proto__" or "constructor" is counted as any other is
    return _renderBlocks(lines, objCreate(null));
}

/** The text of the Markdown's first level 1 heading, as plain text, or "" when it has none. */
export function markdownTitle(markdown: string): string {
    // The first <h1> as renderMarkdown draws it -- so a heading inside a fence, a list's or a quote's
    // included, is the title exactly when it is drawn as one -- as text: its tags taken out, and what
    // encodeAsHtml escaped put back
    const h1 = /<h1 id="[^"]*">([\s\S]*?)<\/h1>/.exec(renderMarkdown(markdown));
    let text = h1 ? strReplace(h1[1], /<[^>]*>/g, "") : "";
    text = strReplace(strReplace(strReplace(strReplace(text, /&lt;/g, "<"), /&gt;/g, ">"), /&quot;/g, "\""), /&#39;/g, "'");

    return strTrim(strReplace(text, /&amp;/g, "&"));
}
