/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import { Module, findSourceMap } from "module";
import * as os from "os";
import * as path from "path";
import { TraceMap, originalPositionFor } from "@jridgewell/trace-mapping";
import { asString, isString, strIndexOf, strSplit, strStartsWith, strSubstring, strTrimEnd } from "@nevware21/ts-utils";
import { getCompiledFile } from "../compile/tsCompile";
import { splitStack } from "../shared/failureStack";
import { _findInlineMap } from "./inlineMap";

/**
 * The place in a source file that a place in its compiled text came from.
 * @param map - The source map, or `null` for a text that is the file as it was written.
 * @param fileName - The file that was compiled.
 * @param line - The line of the compiled text, from 1.
 * @param column - The column, from 1, as a stack has it.
 * @returns `file:line:column`, or `null` when the map does not say.
 */
export function _originalPlace(map: TraceMap | null, fileName: string, line: number, column: number): string | null {
    if (!map) {
        return fileName + ":" + line + ":" + column;
    }

    const found = originalPositionFor(map, { line: line, column: column > 0 ? column - 1 : 0 });
    if (!found || !found.source || found.line === null) {
        return null;
    }

    let source = fileName;
    if (path.posix.basename(found.source) !== path.basename(fileName)) {
        if (strStartsWith(found.source, "/")) {
            // A package's own map, which is given the page's path to its source: the file it has is as good
            return fileName + ":" + line + ":" + column;
        }

        source = path.resolve(path.dirname(fileName), found.source);
    }

    return source + ":" + found.line + ":" + ((found.column || 0) + 1);
}

// The place a V8 frame ends with: in brackets when the frame names a function, and on its own otherwise
const _rNamedFrame = /^(\s*at [^(]*? \()(.+):(\d+):(\d+)(\))$/;
const _rBareFrame = /^(\s*at (?:async )?)(.+):(\d+):(\d+)()$/;

// Where Node says a syntax error is, ahead of its stack, as V8 gives it no frame of its own: the file and line,
// that line of code, and a caret under the column
const _rArrow = /^([^\r\n]+):(\d+)\r?\n([^\r\n]*)\r?\n([ \t]*)\^+[^\r\n]*/;

/**
 * Where a syntax error is.
 */
export interface ISyntaxPlace {
    /** The file. */
    file: string;

    /** The line, from 1. */
    line: number;

    /** The column, from 1. */
    column: number;

    /** The text of that line, or `null` when it is not known. */
    code: string | null;
}

/**
 * The place Node gives ahead of a syntax error's stack, with how long that part of the stack is, or `null`
 * when it has none.
 */
export function _arrowPlace(stack: string): { place: ISyntaxPlace, length: number } | null {
    const match = _rArrow.exec(stack);

    return match ? {
        place: { file: match[1], line: parseInt(match[2], 10), column: match[4].length + 1, code: match[3] },
        length: match[0].length
    } : null;
}

/**
 * Says where a syntax error is, as Node does ahead of its stack, and with the column: the file, line and
 * column, the text of the line, and a caret under the column.
 * @param place - Where it is: in the text that was compiled from the file, when `findPlace` is given.
 * @param findPlace - Gives the place in the file as it was written, `file:line:column`, whose line is then
 * read from it, or `null` to keep `place` as it is.
 */
export function _syntaxArrow(place: ISyntaxPlace, findPlace?: (file: string, line: number, column: number) => string | null): string {
    let found = place;
    const mapped = findPlace ? /^(.*):(\d+):(\d+)$/.exec(findPlace(place.file, place.line, place.column) || "") : null;
    if (mapped) {
        found = { file: mapped[1], line: parseInt(mapped[2], 10), column: parseInt(mapped[3], 10), code: null };
        try {
            // eslint-disable-next-line security/detect-non-literal-fs-filename
            const lines = strSplit(fs.readFileSync(found.file, "utf8"), /\r?\n/);
            found.code = found.line <= lines.length ? lines[found.line - 1] : null;
        } catch (e) {
            // The place alone, then
        }
    }

    // A file by the path of this system, and anything else, as evaluated code's `evalmachine.<anonymous>`, as it is
    const text = (path.isAbsolute(found.file) ? path.resolve(found.file) : found.file) + ":" + found.line + ":" + found.column;
    if (found.code === null) {
        return text;
    }

    // A tab stays one, so that the caret is under the column however wide the terminal shows it
    return text + "\n" + found.code + "\n" + strSubstring(found.code, 0, found.column - 1).replace(/[^\t]/g, " ") + "^";
}

// The probe's map moves its one line to this one (see _nodeMapsStacks)
const _PROBE_LINE = 50;
let _probeKey: any[] | null = null;
let _probeMapped = false;

/**
 * Whether Node gives a stack the places its source maps have, as it does when it is run with
 * `--enable-source-maps` or once `process.setSourceMapsEnabled(true)` is called, unless an
 * `Error.prepareStackTrace` of a library's own formats stacks in its place: one that wraps Node's, as Babel's
 * does, still gets them from Node 20, and none does on Node 18. So Node is asked: a module of the runner's
 * own, whose map moves its one line to line 50, gives an error, whose stack says. The answer is kept until
 * either changes.
 */
function _nodeMapsStacks(): boolean {
    const enabled = (process as any).sourceMapsEnabled;
    if (enabled === false) {
        return false;
    }

    const format = Error.prepareStackTrace;
    if (!_probeKey || _probeKey[0] !== enabled || _probeKey[1] !== format) {
        _probeKey = [ enabled, format ];
        _probeMapped = false;
        try {
            // A file of no folder that matters, which is never read: the map is in the text, as the TypeScript
            // hook leaves it, and Node keeps it as it compiles the text, if it maps stacks then
            const file = path.join(os.tmpdir(), "tripwire-source-map-probe.js");
            const map = { version: 3, sources: [ "tripwire-source-map-probe.ts" ], names: [] as string[], mappings: "AAiDA" };
            const probe: any = new Module(file);
            probe.filename = file;
            probe._compile("module.exports = function () { return new Error(\"probe\"); };\n" +
                "//# sourceMappingURL=data:application/json;base64," + Buffer.from(JSON.stringify(map)).toString("base64") + "\n", file);

            const stack = probe.exports().stack;
            _probeMapped = isString(stack) && strIndexOf(stack, "tripwire-source-map-probe.ts:" + _PROBE_LINE + ":") !== -1;
        } catch (e) {
            // Mapped here, then
        }
    }

    return _probeMapped;
}

/**
 * Whether Node has already given the frames of a file their places in it: it maps stacks (see
 * {@link _nodeMapsStacks}) and has the map the TypeScript hook left in the file's compiled text, which it
 * keeps for each file it loads while it maps them, and mapping a place again would move it. Node also keeps
 * maps when NODE_V8_COVERAGE is set, without mapping stacks, so both are asked.
 */
function _nodeMapped(file: string): boolean {
    try {
        return _nodeMapsStacks() && !!findSourceMap(file);
    } catch (e) {
        return false;
    }
}

/**
 * The place in a file the TypeScript hook compiled that a place in its compiled text came from, or `null` for
 * a file it did not, for one that nyc counts the coverage of (nyc compiled it again, and gives no map of that),
 * and for one whose places Node has already given (see {@link _nodeMapped}).
 */
function _nodePlace(file: string, line: number, column: number): string | null {
    const compiled = getCompiledFile(file);
    if (!compiled || ((globalThis as any).__coverage__ || {})[file] || _nodeMapped(file)) {
        return null;
    }

    if (compiled.map === undefined) {
        const inline = _findInlineMap(compiled.text);
        compiled.map = inline ? new TraceMap(inline.map) : null;
    }

    return compiled.map ? _originalPlace(compiled.map, file, line, column) : null;
}

// What the node target has already mapped: an error can be the failure of more than one test, or be both a
// hook's and the run's
let _mapped: { [stack: string]: boolean } = {};

/**
 * A stack of the node target's with the places in test files, and in whatever else the TypeScript hook
 * compiled, as they are in the files: Node has those of the compiled text, whose lines are not the same.
 * Not in one that nyc counts the coverage of: nyc compiled it again, and gives no map of that. Nor in one
 * Node has mapped itself, as it does with `--enable-source-maps`.
 * @param stack - The stack, as Node gave it.
 * @param message - The message of the error it is of, which is left as it is.
 */
export function mapNodeStack(stack: string, message?: string): string {
    if (!stack || _mapped[stack]) {
        return stack;
    }

    const parts = splitStack(stack, message || "");
    const lines = parts.frames.map((frame) => {
        const match = _rNamedFrame.exec(frame) || _rBareFrame.exec(frame);
        const place = match ? _nodePlace(match[2], parseInt(match[3], 10), parseInt(match[4], 10)) : null;

        return place ? match[1] + place + match[5] : frame;
    });

    const result = parts.header.concat(lines).join("\n");
    _mapped[result] = true;

    return result;
}

/**
 * Gives an error the stack {@link mapNodeStack} makes of its own, and a syntax error the place in the file as
 * it was written: Node gives that of the compiled text. Best effort: an error can be frozen, and what is thrown
 * need not be one.
 */
export function mapNodeError(error: any): void {
    try {
        const stack = error && error.stack;
        if (stack && isString(stack)) {
            let toMap = stack;
            const arrow = !_mapped[stack] && error.name === "SyntaxError" ? _arrowPlace(stack) : null;

            // Only one in a file: one in code that was evaluated has the place Node gave it, and no file to read
            if (arrow && path.isAbsolute(arrow.place.file)) {
                toMap = _syntaxArrow(arrow.place, _nodePlace) + strSubstring(stack, arrow.length);
            }

            const mapped = mapNodeStack(toMap, error.message ? asString(error.message) : "");
            if (mapped !== stack) {
                error.stack = mapped;
            }
        }
    } catch (e) {
        // Printed as it is
    }
}

/** Forgets what {@link mapNodeStack} has mapped: a run's failures are no longer of use to the next. */
export function clearMappedStacks(): void {
    _mapped = {};
}

/**
 * A module of a browser or worker run, as the page was served it.
 */
export interface IServedModule {
    /** The file it is, or the name of one of the runner's own that is none. */
    moduleId: string;

    /** The path the page has it from, which a bundle's modules share. */
    url: string;

    /** The line of what is served that the module's own first line is on, from 1. */
    firstLine: number;

    /** How many lines it has. */
    lines: number;

    /** Its compiled text, before it was wrapped. */
    code: string;

    /** The source map of that text, when it has one: looked for, or made, once a failure needs it. */
    map?: TraceMap | null;
}

// The place any browser's frame ends with: the URL, the line and the column
const _rServedPlace = /https?:\/\/[^\s'"<>]+?:(\d+):(\d+)/g;

// The module a require() is for, which is served with the file's whole path in place of what was written
const _rRequired = /require\s*\(\s*["'][^"']*["']\s*\)/g;

/**
 * Whether what a file compiles to now is what the page was served, whatever each names the modules it
 * requires.
 */
export function _isSameCode(compiled: string, served: string): boolean {
    return strTrimEnd(compiled.replace(_rRequired, "require()")) === strTrimEnd(served.replace(_rRequired, "require()"));
}

/**
 * The place in its file, `file:line:column`, that a place in the compiled text a module was served came from,
 * or `null` when there should be a map of that text, but is not.
 * @param served - The module.
 * @param line - The line in its compiled text, from 1.
 * @param column - The column, from 1.
 * @param getMap - Gives the module's source map: `null` for one that is served as it was written, and
 * `undefined` when there should be one, but is not.
 */
export function _servedPlace(served: IServedModule, line: number, column: number, getMap: (served: IServedModule) => any): string | null {
    if (served.map === undefined) {
        let map: any;
        try {
            map = getMap(served);
        } catch (e) {
            // The place is then left as it is
        }

        if (map === undefined) {
            return null;
        }

        served.map = map ? new TraceMap(map) : null;
    }

    return _originalPlace(served.map, served.moduleId, line, column);
}

/**
 * Creates the function that gives what a page reports -- its log, and its run's failures -- the places in
 * the test files, and the other modules it was served, for those in what it was served.
 * @param getModules - The modules the page was served.
 * @param getMap - Gives a module's source map: `null` for one that is served as it was written, and
 * `undefined` when there should be one, but is not.
 */
export function createServedMapper(getModules: () => IServedModule[], getMap: (served: IServedModule) => any): (text: string) => string {
    function _find(urlPath: string, line: number): IServedModule | null {
        const modules = getModules();
        for (let lp = 0; lp < modules.length; lp++) {
            const served = modules[lp];
            if (served.url === urlPath && line >= served.firstLine && line < served.firstLine + served.lines) {
                return served;
            }
        }

        return null;
    }

    function _mapPlace(place: string, line: string, column: string): string {
        const url = strSubstring(place, 0, place.length - line.length - column.length - 2);
        const pathStart = strIndexOf(url, "/", strIndexOf(url, "://") + 3);
        let urlPath = pathStart === -1 ? "" : strSplit(strSubstring(url, pathStart), /[?#]/)[0];
        try {
            urlPath = decodeURI(urlPath);
        } catch (e) {
            // As it is
        }

        const lineNo = parseInt(line, 10);
        const served = _find(urlPath, lineNo);
        const found = served ? _servedPlace(served, lineNo - served.firstLine + 1, parseInt(column, 10), getMap) : null;

        // Forward slashes on every system: the text may be a JSON reporter's, in which a backslash escapes
        return found ? found.replace(/\\/g, "/") : place;
    }

    return (text) => {
        return isString(text) && strIndexOf(text, "://") !== -1 ? text.replace(_rServedPlace, _mapPlace) : text;
    };
}
