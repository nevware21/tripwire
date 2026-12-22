/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

// Both only as the last thing in the text: a test can have one in a string of its own

// eslint-disable-next-line security/detect-unsafe-regex
const _inlineSourceMapCommentRe = /\r?\n?\/\/[#@][ \t]*sourceMappingURL=data:application\/json(?:;charset=[^;]+)?;base64,([A-Za-z0-9+/=]+)\s*$/;

// Any, inline or external, as a package's own "//# sourceMappingURL=foo.js.map" to the file beside it
const _anySourceMapCommentRe = /\r?\n?\/\/[#@][ \t]*sourceMappingURL=[^\s"'`]*\s*$/;

/**
 * Where the inline base64 source map that ends `source` is, and the map: `null` when it has none that can
 * be read.
 */
export function _findInlineMap(source: string): { index: number, map: any } | null {
    const match = source.match(_inlineSourceMapCommentRe);
    if (!match) {
        return null;
    }

    try {
        return { index: match.index as number, map: JSON.parse(Buffer.from(match[1], "base64").toString("utf8")) };
    } catch (e) {
        return null;
    }
}

/** `source` without the comment that names its source map, if it ends with one. */
export function _withoutMapComment(source: string): string {
    return source.replace(_anySourceMapCommentRe, "");
}

/** `source` with `map` as its source map, in place of any it had. */
export function _withInlineMap(source: string, map: any): string {
    return _withoutMapComment(source) +
        "\n//# sourceMappingURL=data:application/json;base64," + Buffer.from(JSON.stringify(map), "utf8").toString("base64");
}
