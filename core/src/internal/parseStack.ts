/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2024-2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { arrSlice, isString, objDefineProps, strEndsWith, strIndexOf, strSplit, strSubstring, strTrim } from "@nevware21/ts-utils";
import { EMPTY_STRING } from "./const";

// eslint-disable-next-line security/detect-unsafe-regex
const rStackLine = /^\s{0,20}at\s{1,10}(\w+\.)?(\w+)\s/;
const rIsStackDetailLine = /^\s{0,20}at\s/;
const rAnyStackLine = /^\s{0,20}at\s/m;
const rInnerException = /Inner Exception.*/;

export interface IParsedStack {
    readonly stack: string;
    name: string;
    message: string;
    trailMessage: string;
    readonly lines: string[];

    formatStack(maxLines?: number): string;
    trimStack(funcName: string): IParsedStack;
    removeInnerStack(): IParsedStack;
}

/**
 * Where the message starts the "Name: message" header V8 starts a stack with, or -1 when it does not: on the
 * first line, after a name and ": " or nothing, and all of it, so the line (or the stack) ends where it does.
 * A stack of Firefox or Safari, which has no header, can start as the message does (a message of "custom" and
 * a first frame of "customError@..."), as can a name ("Timeout" of "TimeoutError: Timeout"): neither is it.
 * @param stack - The raw stack string.
 * @param message - The message of the error it is the stack of.
 */
function _headerPos(stack: string, message: string): number {
    let msgPos = strIndexOf(stack, message);
    while (msgPos >= 0) {
        let prefix = strSubstring(stack, 0, msgPos);
        if (strIndexOf(prefix, "\n") !== -1) {
            // Past the first line
            break;
        }

        let msgEnd = msgPos + message.length;
        let next = strSubstring(stack, msgEnd, msgEnd + 1);
        if ((!prefix || strEndsWith(prefix, ": ")) && (!next || next === "\n" || next === "\r")) {
            return msgPos;
        }

        msgPos = strIndexOf(stack, message, msgPos + 1);
    }

    return -1;
}

/**
 * Parse the given strack string into a structured object
 * @param stack - The raw stack string
 * @param message - The message of the error it is the stack of, when that is known. It is then told apart
 * from the frames by its own text rather than by the first line that looks like one, which a message may
 * have too (one quoting another error's stack, say); and a stack that does not start with it, as no stack
 * of Firefox or Safari does, is all frames.
 * @returns - The parsed stack object
 */
export function parseStack(stack: string | undefined, message?: string): IParsedStack {
    let theStack = stack;
    let theMessage: string = null;
    let theName: string = null;
    let trailingMessage: string = null;
    let stackLines: string[] = [];
    let isParsed = false;
    let regnStack = false;

    function _parseStackDetail() {
        if (!isParsed) {
            let lines = isString(stack) ? strSplit(stack, "\n") : [];
            let linesLen = lines.length;
            let idx = 0;
            let startLine = -1;
            let lastLine = -1;
            let hasHeader = false;

            if (message && linesLen) {
                // Lines only of a string
                let msgPos = _headerPos(stack as string, message);
                if (msgPos >= 0) {
                    hasHeader = true;
                    theName = msgPos > 0 ? strSubstring(stack, 0, msgPos - 2) : null;
                    theMessage = message;
                    idx = strSplit(message, "\n").length;
                } else if (!rAnyStackLine.test(stack)) {
                    // Firefox and Safari: a frame a line ("name@url:line:column"), and no message
                    hasHeader = true;
                    theMessage = message;
                    startLine = 0;
                    lastLine = idx = linesLen;
                }
            }

            while (idx < linesLen) {
                let line = lines[idx];
                if (rIsStackDetailLine.test(line)) {
                    if (!hasHeader && !theMessage) {
                        // Message was all lines before this one
                        theMessage = arrSlice(lines, 0, idx).join("\n");
                    }

                    if (startLine === -1) {
                        startLine = idx;
                    }

                    lastLine = idx;
                } else if (hasHeader ? startLine >= 0 : theMessage) {
                    trailingMessage = arrSlice(lines, idx).join("\n");
                    break;
                }

                idx++;
            }

            stackLines = [];
            if (startLine >= 0) {
                stackLines = arrSlice(lines, startLine, lastLine + 1);
            } else if (!hasHeader) {
                // No stack so everything is the message
                theMessage = arrSlice(lines).join("\n");
            }

            isParsed = true;

            let nameIdx = hasHeader ? -1 : strIndexOf(theMessage, ": ");
            if (nameIdx >= 0) {
                // Simple validation to ensure we really have a leading "name"
                if (/^\w*:\s/.test(strSubstring(theMessage, 0, nameIdx + 2))) {
                    theName = strSubstring(theMessage, 0, nameIdx);
                    theMessage = strSubstring(theMessage, nameIdx + 2);
                }
            }
        }
    }

    let parsedStack: IParsedStack = {} as IParsedStack;
    return objDefineProps(parsedStack, {
        stack: {
            g: () => {
                if (regnStack) {
                    theStack = _formatStack(theName, theMessage, stackLines, trailingMessage, 99);
                    regnStack = false;
                }

                return theStack;
            }
        },
        name: {
            g: () => {
                _parseStackDetail();
                return theName || "<unknown>";
            },
            s: (value: string) => {
                _parseStackDetail();
                if (value !== theName) {
                    theName = value;
                    regnStack = true;
                }
            }
        },
        message: {
            g: () => {
                _parseStackDetail();
                return theMessage || EMPTY_STRING;
            },
            s: (value: string) => {
                _parseStackDetail();
                if (value !== theMessage) {
                    theMessage = value;
                    regnStack = true;
                }
            }
        },
        trailMessage: {
            g: () => {
                _parseStackDetail();
                return trailingMessage || EMPTY_STRING;
            },
            s: (value: string) => {
                _parseStackDetail();
                if (value !== trailingMessage) {
                    trailingMessage = value;
                    regnStack = true;
                }
            }
        },
        lines: {
            g: () => {
                _parseStackDetail();
                return stackLines || [];
            }
        },
        formatStack: {
            g: () => {
                return function (maxLines?: number) {
                    _parseStackDetail();
                    return _formatStack(theName, theMessage, stackLines || [], trailingMessage || EMPTY_STRING, maxLines);
                };
            }
        },
        trimStack: {
            g: () => {
                return (funcName: string) => {
                    _parseStackDetail();
                    _trimStack(stackLines, funcName);
                    return parsedStack;
                };
            }
        },
        removeInnerStack: {
            g: () => {
                return () => {
                    _parseStackDetail();
                    if (trailingMessage) {
                        let trailLines = strSplit(trailingMessage, "\n");
                        for (let lp = 0; lp < trailLines.length; lp++) {
                            if (rInnerException.test(trailLines[lp])) {
                                trailLines = arrSlice(trailLines, 0, lp);
                                break;
                            }
                        }

                        trailingMessage = trailLines.join("\n");
                        if (strTrim(trailingMessage) === EMPTY_STRING) {
                            trailingMessage = null;
                        }
                    }

                    return parsedStack;
                };
            }
        }
    });
}

function _formatStack(name: string, message: string, lines: string[], trailMessage: string, maxLines?: number): string {
    let formattedStack = name ? name + ": " + message : message;
    let numLines = maxLines || ((Error as any).stackTraceLimit || 10);
    let theLines = arrSlice(lines, 0, numLines);
    if (formattedStack && theLines.length > 0) {
        formattedStack += "\n";
        formattedStack += arrSlice(theLines, 0, numLines).join("\n");
    }

    if (trailMessage) {
        formattedStack += "\n";
        formattedStack += trailMessage;
    }

    return formattedStack;
}

/**
 * Internal function to trim the stack to the given function name
 * @param stackLines - The stack lines
 * @param funcName - The function name to trim to
 */
function _trimStack(stackLines: string[], funcName: string) {
    // Try and find the function name in the stack
    for (let lp = 0; lp < stackLines.length; lp++) {
        let matches = rStackLine.exec(stackLines[lp]);
        if (matches && matches.length > 2 && matches[2] == funcName) {
            stackLines.splice(0, lp);
            break;
        }
    }
}