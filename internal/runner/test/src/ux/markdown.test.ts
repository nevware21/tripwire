/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { assert } from "@nevware21/tripwire";
import { _safeHref, _slug, markdownTitle, renderMarkdown } from "../../../src/ux/browser/ui/markdown";

/**
 * The Markdown renderer behind the server's help page: the parts of Markdown that page is written in,
 * drawn as HTML, and every piece of its text escaped -- whatever the Markdown holds, it adds no
 * markup, script or link of its own to the page.
 */
describe("ux markdown", () => {
    describe("blocks", () => {
        it("draws headings with anchors to link to, a second of the same name getting one of its own", () => {
            const html = renderMarkdown("# Tripwire server help\n\n## Pages\n### `--bind-address` and *exposure*\n## Pages ##");

            assert.includes(html, "<h1 id=\"tripwire-server-help\">Tripwire server help</h1>");
            assert.includes(html, "<h2 id=\"pages\">Pages</h2>");
            assert.includes(html, "<h3 id=\"--bind-address-and-exposure\"><code>--bind-address</code> and <em>exposure</em></h3>");
            assert.includes(html, "<h2 id=\"pages-1\">Pages</h2>", "without its closing hashes");
            assert.equal(renderMarkdown("#hashtag"), "<p>#hashtag</p>", "a hash with no space after it is text");

            const proto = renderMarkdown("# __proto__\n# __proto__\n# constructor\n# constructor");
            assert.includes(proto, "<h1 id=\"__proto__\">");
            assert.includes(proto, "<h1 id=\"__proto__-1\">", "a heading named after Object's own is counted as any other");
            assert.includes(proto, "<h1 id=\"constructor-1\">");

            const taken = renderMarkdown("# Foo\n# Foo\n# Foo 1\n# Foo\n# Foo 1");
            assert.includes(taken, "<h1 id=\"foo-1\">Foo</h1>");
            assert.includes(taken, "<h1 id=\"foo-1-1\">Foo 1</h1>", "a heading of its own already holds foo-1, as GitHub counts them");
            assert.includes(taken, "<h1 id=\"foo-2\">Foo</h1>");
            assert.includes(taken, "<h1 id=\"foo-1-2\">Foo 1</h1>");
        });

        it("joins a paragraph's lines, and ends it at a blank line or the next block", () => {
            assert.equal(renderMarkdown("one\ntwo\n\nthree"), "<p>one\ntwo</p>\n<p>three</p>");
            assert.equal(renderMarkdown("text\n## Heading"), "<p>text</p>\n<h2 id=\"heading\">Heading</h2>");
            assert.equal(renderMarkdown("ends here  \nnext"), "<p>ends here<br>\nnext</p>", "two trailing spaces break the line");
            assert.equal(renderMarkdown("\r\nwindows\r\nlines\r\n"), "<p>windows\nlines</p>", "whatever the line endings");
        });

        it("draws tight lists inline, loose ones as paragraphs, and nests them by indentation", () => {
            assert.equal(renderMarkdown("- one\n- two"), "<ul>\n<li>one</li>\n<li>two</li>\n</ul>");
            assert.equal(renderMarkdown("1. one\n2. two"), "<ol>\n<li>one</li>\n<li>two</li>\n</ol>");
            assert.equal(renderMarkdown("3) three"), "<ol start=\"3\">\n<li>three</li>\n</ol>", "numbered from its first");
            assert.equal(renderMarkdown("- one\n\n- two"), "<ul>\n<li><p>one</p></li>\n<li><p>two</p></li>\n</ul>");
            assert.equal(renderMarkdown("- one\n  - nested\n  - again\n- two"),
                "<ul>\n<li>one\n<ul>\n<li>nested</li>\n<li>again</li>\n</ul></li>\n<li>two</li>\n</ul>");
            assert.equal(renderMarkdown("- a long\n  item\nlazily continued"), "<ul>\n<li>a long\nitem\nlazily continued</li>\n</ul>");
            assert.equal(renderMarkdown("- item\n\nafter"), "<ul>\n<li>item</li>\n</ul>\n<p>after</p>", "a paragraph after a blank line is not the list's");
            assert.equal(renderMarkdown("- dash\n1. number"), "<ul>\n<li>dash</li>\n</ul>\n<ol>\n<li>number</li>\n</ol>", "a list of another kind is a list of its own");
        });

        it("keeps an item a few spaces out of line in its list, while it is not far enough in to be inside the one before", () => {
            assert.equal(renderMarkdown("1. one\n 5. five"), "<ol>\n<li>one</li>\n<li>five</li>\n</ol>");
            assert.equal(renderMarkdown("- one\n - two"), "<ul>\n<li>one</li>\n<li>two</li>\n</ul>");
            assert.equal(renderMarkdown("  - a\n- b"), "<ul>\n<li>a</li>\n<li>b</li>\n</ul>", "further out as well");
            assert.equal(renderMarkdown("- a\n\n - b"), "<ul>\n<li><p>a</p></li>\n<li><p>b</p></li>\n</ul>", "across a blank line");
            assert.equal(renderMarkdown("- one\n  - nested"), "<ul>\n<li>one\n<ul>\n<li>nested</li>\n</ul></li>\n</ul>", "as far in as the text is inside it");
        });

        it("keeps fenced code as it is, escaped, naming its language", () => {
            assert.equal(renderMarkdown("```sh\ntripwire --help\n  <b>& \"x\"</b>\n```"),
                "<pre><code class=\"language-sh\">tripwire --help\n  &lt;b&gt;&amp; &quot;x&quot;&lt;/b&gt;</code></pre>");
            assert.equal(renderMarkdown("~~~\n# not a heading\n- nor a list\n~~~"), "<pre><code># not a heading\n- nor a list</code></pre>");
            assert.equal(renderMarkdown("````\n```\ninner\n```\n````"), "<pre><code>```\ninner\n```</code></pre>", "closed only by a fence as long");
            assert.equal(renderMarkdown("```\nnever closed"), "<pre><code>never closed</code></pre>");
        });

        it("draws block quotes and rules", () => {
            assert.equal(renderMarkdown("> **Note** -- one\n> two"), "<blockquote>\n<p><strong>Note</strong> -- one\ntwo</p>\n</blockquote>");
            assert.equal(renderMarkdown("> note\n## Next\n> again\n- item"), "<blockquote>\n<p>note</p>\n</blockquote>\n<h2 id=\"next\">Next</h2>\n<blockquote>\n<p>again</p>\n</blockquote>\n<ul>\n<li>item</li>\n</ul>",
                "a block of its own ends the quote, as a blank line does");
            assert.equal(renderMarkdown("> in\n2019. the year\n1. one"), "<blockquote>\n<p>in</p>\n</blockquote>\n<ol start=\"2019\">\n<li>the year</li>\n<li>one</li>\n</ol>",
                "a list from any number ends a quote, as cmark and GitHub have it");
            assert.equal(renderMarkdown("- item\n2019. the year\n1. one"), "<ul>\n<li>item</li>\n</ul>\n<ol start=\"2019\">\n<li>the year</li>\n<li>one</li>\n</ol>",
                "and a list item");
            assert.equal(renderMarkdown("text\n2019. the year"), "<p>text\n2019. the year</p>", "only a list from 1 starts one against a paragraph");
            assert.equal(renderMarkdown("text\n1. one"), "<p>text</p>\n<ol>\n<li>one</li>\n</ol>");
            assert.equal(renderMarkdown("text\n* item"), "<p>text</p>\n<ul>\n<li>item</li>\n</ul>");
            assert.equal(renderMarkdown("text\n*"), "<p>text\n*</p>", "a marker alone starts no list against a paragraph");
            assert.equal(renderMarkdown("text\n1."), "<p>text\n1.</p>");
            assert.equal(renderMarkdown("before\n\n---\n\n***"), "<p>before</p>\n<hr>\n<hr>");
        });

        it("draws pipe tables, with their alignment, and a pipe that is escaped or in code as text", () => {
            const html = renderMarkdown("| Path | Method | Notes |\n|:---|:---:|---:|\n| `/api/a\\|b` | GET | `x | y` |\n| short |");

            assert.includes(html, "<thead><tr><th style=\"text-align: left\">Path</th><th style=\"text-align: center\">Method</th><th style=\"text-align: right\">Notes</th></tr></thead>");
            assert.includes(html, "<td style=\"text-align: left\"><code>/api/a|b</code></td>", "an escaped pipe in code is a pipe, as GitHub draws it");
            assert.includes(html, "<td style=\"text-align: right\"><code>x | y</code></td>");
            assert.includes(html, "<tr><td style=\"text-align: left\">short</td><td style=\"text-align: center\"></td><td style=\"text-align: right\"></td></tr>", "a short row is filled out");
            assert.includes(renderMarkdown("a \\| b | c\n--- | ---\n1 | 2"), "<th>a | b</th><th>c</th>");
            assert.equal(renderMarkdown("a | b\n---"), "<p>a | b</p>\n<hr>", "a delimiter row of another width makes no table");
        });
    });

    describe("inline", () => {
        it("draws code, strong, emphasis and strikethrough, leaving snake_case and lone markers alone", () => {
            assert.equal(renderMarkdown("`code` **strong** __also__ *em* _em_ ~~gone~~"),
                "<p><code>code</code> <strong>strong</strong> <strong>also</strong> <em>em</em> <em>em</em> <del>gone</del></p>");
            assert.equal(renderMarkdown("snake_case_name and 2 * 3 * 4"), "<p>snake_case_name and 2 * 3 * 4</p>");
            assert.equal(renderMarkdown("**bold with `code` inside**"), "<p><strong>bold with <code>code</code> inside</strong></p>");
            assert.equal(renderMarkdown("``a ` tick``"), "<p><code>a ` tick</code></p>", "a longer fence holds a backtick");
            assert.equal(renderMarkdown("` padded `"), "<p><code>padded</code></p>");
            assert.equal(renderMarkdown("an `unclosed tick"), "<p>an `unclosed tick</p>");
            assert.equal(renderMarkdown("``a`````b``"), "<p><code>a`````b</code></p>", "a longer run of backticks is code, and no part of it the close");
            assert.equal(renderMarkdown("`a```b`"), "<p><code>a```b</code></p>");
        });

        it("keeps code and escaped characters out of emphasis", () => {
            assert.equal(renderMarkdown("`*not em*` \\*literal\\* \\_too\\_"), "<p><code>*not em*</code> *literal* _too_</p>");
            assert.equal(renderMarkdown("a \\` tick"), "<p>a ` tick</p>");
            assert.equal(renderMarkdown("back\\slash \\n"), "<p>back\\slash \\n</p>", "a backslash before a letter stays");
        });

        it("draws links, with their titles, rel on another site's, and their text drawn too", () => {
            assert.equal(renderMarkdown("[the guide](https://github.com/nevware21/tripwire/blob/main/docs/test-runner.md \"Every option\")"),
                "<p><a href=\"https://github.com/nevware21/tripwire/blob/main/docs/test-runner.md\" title=\"Every option\" rel=\"noopener noreferrer\">the guide</a></p>");
            assert.equal(renderMarkdown("[`/`](/) and [Pages](#pages) and [**up**](../x?a=1&b=2)"),
                "<p><a href=\"/\"><code>/</code></a> and <a href=\"#pages\">Pages</a> and <a href=\"../x?a=1&amp;b=2\"><strong>up</strong></a></p>");
            assert.equal(renderMarkdown("<https://example.com/a>"), "<p><a href=\"https://example.com/a\" rel=\"noopener noreferrer\">https://example.com/a</a></p>");
            assert.equal(renderMarkdown("[a [nested] one](/x) [wiki(1)](/w(1))"), "<p><a href=\"/x\">a [nested] one</a> <a href=\"/w(1)\">wiki(1)</a></p>");
            assert.equal(renderMarkdown("[not a link] (/x)"), "<p>[not a link] (/x)</p>");
        });

        it("draws a link to anywhere but a page, a fragment or a mail address as its text alone", () => {
            assert.equal(renderMarkdown("[click](javascript:alert(1))"), "<p>click</p>");
            assert.equal(renderMarkdown("[click](JavaScript:alert(1))"), "<p>click</p>", "in any case");
            assert.equal(renderMarkdown("[img](data:text/html,x)"), "<p>img</p>");
            assert.equal(renderMarkdown("[other](//evil.example/x)"), "<p>other</p>", "nor another site's page without a scheme");
            assert.equal(renderMarkdown("<javascript:alert(1)>"), "<p>&lt;javascript:alert(1)&gt;</p>");
            assert.equal(renderMarkdown("[mail](mailto:nobody@example.com)"), "<p><a href=\"mailto:nobody@example.com\">mail</a></p>");
        });

        it("draws no link a browser would read as another scheme or site than it shows", () => {
            // A browser drops spaces and control characters around a URL, and tabs and line breaks in
            // it, before reading its scheme; and reads "\" as "/"
            assert.equal(renderMarkdown("[click](< javascript:alert(1)>)"), "<p>click</p>", "a space before it");
            assert.equal(renderMarkdown("[click](<java" + String.fromCharCode(9) + "script:alert(1)>)"), "<p>click</p>", "a tab in it");
            assert.equal(renderMarkdown("[click](" + String.fromCharCode(1) + "javascript:alert(1))"), "<p>click</p>", "a control character before it");
            assert.equal(renderMarkdown("[other](/\\evil.example)"), "<p>other</p>", "\"/\\host\", which is \"//host\"");
        });

        it("draws no link inside a link's text", () => {
            assert.equal(renderMarkdown("[see <https://a.example>](/x)"), "<p><a href=\"/x\">see &lt;https://a.example&gt;</a></p>");
        });
    });

    describe("escaping", () => {
        it("shows raw HTML as text, wherever it is", () => {
            const evil = "<script>alert(1)</script> <img src=x onerror=alert(1)> \" ' &amp;";
            const escaped = "&lt;script&gt;alert(1)&lt;/script&gt; &lt;img src=x onerror=alert(1)&gt; &quot; &#39; &amp;amp;";

            assert.equal(renderMarkdown(evil), "<p>" + escaped + "</p>");
            assert.equal(renderMarkdown("# " + evil), "<h1 id=\"scriptalert1script-img-srcx-onerroralert1---amp\">" + escaped + "</h1>");
            assert.equal(renderMarkdown("- " + evil), "<ul>\n<li>" + escaped + "</li>\n</ul>");
            assert.equal(renderMarkdown("| " + evil.replace(/"/g, "") + " |\n|---|"),
                "<div class=\"table-scroll\"><table>\n<thead><tr><th>" + escaped.replace("&quot;", "") + "</th></tr></thead>\n</table></div>");
            assert.equal(renderMarkdown("[x\" onclick=\"y](/a\"b \"t\\\"<\")"), "<p><a href=\"/a&quot;b\" title=\"t&quot;&lt;\">x&quot; onclick=&quot;y</a></p>",
                "a quote in a link's text, href or title is escaped, so it ends no attribute");
            assert.equal(renderMarkdown("[ok](/a \"say \\\"hi\\\" <b>\")"), "<p><a href=\"/a\" title=\"say &quot;hi&quot; &lt;b&gt;\">ok</a></p>");
        });

        it("cannot be made to put back what it put aside", () => {
            assert.equal(renderMarkdown("\u00000\u0000 `x`"), "<p>0 <code>x</code></p>", "the placeholder marker is taken out of the text first");
        });

        it("draws nothing for nothing", () => {
            assert.equal(renderMarkdown(""), "");
            assert.equal(renderMarkdown(undefined as any), "");
            assert.equal(renderMarkdown("\uFEFF# Title"), "<h1 id=\"title\">Title</h1>", "nor a byte order mark");
        });
    });

    describe("helpers", () => {
        it("allows a relative URL, a fragment, http(s) and mailto, and nothing else", () => {
            [ "/", "#a", "a/b", "../c", "?q=1", "http://x", "HTTPS://x", "mailto:a@b" ].forEach((href) => {
                assert.equal(_safeHref(href), href, href);
            });
            [ "javascript:x", "vbscript:x", "data:x", "file:///c", "//host/x" ].forEach((href) => {
                assert.isNull(_safeHref(href), href);
            });
            [ " javascript:x", "java" + String.fromCharCode(9) + "script:x", String.fromCharCode(1) + "javascript:x", "javascript:x" + String.fromCharCode(127),
                "/\\host/x", "\\\\host/x", "a b", "a" + String.fromCharCode(10) + "b" ].forEach((href) => {
                assert.isNull(_safeHref(href), JSON.stringify(href));
            });
            assert.equal(_safeHref("a\\b"), "a\\b", "a backslash in a relative path is still that path");
        });

        it("makes anchors as GitHub does, for the docs' own links to keep working", () => {
            assert.equal(_slug("Testing endpoints"), "testing-endpoints");
            assert.equal(_slug("`--bind-address` and exposure"), "--bind-address-and-exposure");
            assert.equal(_slug("Finish & Stop Server"), "finish--stop-server");
            assert.equal(_slug("[Linked](/x) *text*"), "linked-text");
            assert.equal(_slug("!!!"), "section", "a heading of punctuation alone still has one");
            assert.equal(_slug("Über die Größe 日本"), "über-die-größe-日本", "letters of any script are kept, as GitHub keeps them");
        });

        it("finds the first level 1 heading's text, outside any code", () => {
            assert.equal(markdownTitle("```\n# not this\n```\n## nor this\n# The **title** [here](/x)\n# second"), "The title here");
            assert.equal(markdownTitle("no heading"), "");
            assert.equal(markdownTitle("````\n```js\n# not this\n```\n# nor this\n````\n# title"), "title",
                "a fence closes only on a bare marker of its kind and at least its length, as the code is drawn");
            assert.equal(markdownTitle("~~~\n```\n# not this\n~~~\n# title"), "title");
            assert.equal(markdownTitle("- item\n\n  ```\n  # not this\n  ```\n# title"), "title", "nor a heading in a list item's code");
            assert.equal(markdownTitle("> # Quoted & \"said\"\n# second"), "Quoted & \"said\"", "a heading drawn in a quote is drawn, so it is the title -- as text");
            assert.equal(markdownTitle("# <b>tag</b> `a < b`"), "<b>tag</b> a < b", "as it was written, not as it is escaped");
        });
    });
});
