/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

/**
 * The parts of a browser the interactive page's modules (src/ux/browser/ui) touch, as plain objects,
 * so those modules can be tested on node.
 */

/** A listener added to a stand-in element or document. */
interface IListener {
    fn: (evt: any) => void;
    capture: boolean;
}

/** A small DOM event: its type, plus whatever the test sets on it (`key`, ...). */
export function stubEvent(type: string, extra?: { [name: string]: any }): any {
    const evt: any = {
        type: type,
        target: null,
        defaultPrevented: false,
        propagationStopped: false,
        preventDefault: () => {
            evt.defaultPrevented = true;
        },
        stopPropagation: () => {
            evt.propagationStopped = true;
        }
    };

    return Object.assign(evt, extra || {});
}

function _listen(listeners: { [type: string]: IListener[] }, type: string, fn: (evt: any) => void, options?: any): void {
    const capture = options === true || !!(options && options.capture);
    (listeners[type] = listeners[type] || []).push({ fn: fn, capture: capture });
}

function _unlisten(listeners: { [type: string]: IListener[] }, type: string, fn: (evt: any) => void): void {
    const found = listeners[type] || [];
    for (let lp = found.length - 1; lp >= 0; lp--) {
        if (found[lp].fn === fn) {
            found.splice(lp, 1);
        }
    }
}

function _fire(owner: any, evt: any, capture: boolean): void {
    const found = ((owner && owner.listeners && owner.listeners[evt.type]) || []).slice(0);
    for (let lp = 0; lp < found.length && !evt.propagationStopped; lp++) {
        if (found[lp].capture === capture) {
            found[lp].fn(evt);
        }
    }
}

/**
 * Whether `el` matches a simple selector -- a tag name, `.class`, `#id`, or an attribute test such as
 * `[role='menuitem']` or `[hidden]` -- or any one of a comma separated list of them.
 */
function _matches(el: any, selector: string): boolean {
    if (selector.indexOf(",") !== -1) {
        return selector.split(",").some((part) => _matches(el, part));
    }

    const sel = selector.trim();
    const attr = /^\[([\w-]+)(?:=['"]?([^'"\]]*)['"]?)?\]$/.exec(sel);
    if (attr) {
        return attr[2] === undefined ? el.hasAttribute(attr[1]) : el.getAttribute(attr[1]) === attr[2];
    }

    if (sel.charAt(0) === ".") {
        return el.classList.contains(sel.substring(1));
    }

    if (sel.charAt(0) === "#") {
        return el.id === sel.substring(1);
    }

    return String(el.tagName || "").toLowerCase() === sel.toLowerCase();
}

/**
 * An element's `style`: plain properties, as the page sets `style.display`, and the custom ones it
 * sets through `setProperty` (`--ui-zoom`), kept in `props`. The methods are not enumerable, so a
 * deep comparison of a style sees only what the page set on it directly.
 */
function _stubStyle(): any {
    const style: any = {};
    const props: { [name: string]: string } = {};
    const hidden = (name: string, value: any) => Object.defineProperty(style, name, { value: value, enumerable: false });

    hidden("props", props);
    hidden("setProperty", (name: string, value: any) => {
        props[name] = String(value);
    });
    hidden("getPropertyValue", (name: string) => (name in props ? props[name] : ""));
    hidden("removeProperty", (name: string) => {
        const was = name in props ? props[name] : "";
        delete props[name];

        return was;
    });

    return style;
}

/**
 * A plain object with the element members the ui modules under test touch. `kids` holds its children;
 * setting `textContent` clears them, as a real element does, while reading it returns only the text
 * set on this element (see {@link textOf} for the text of a whole subtree).
 */
export function stubElement(id: string, tagName?: string): any {
    const attrs: { [name: string]: string } = {};
    const classes: string[] = [];
    const listeners: { [type: string]: IListener[] } = {};
    let text = "";
    let html = "";

    // Takes `child` from where it is -- this element included, so appending a child it has moves it
    // to the end, as a real element does, rather than listing it twice
    function _adopt(child: any): void {
        if (child && child.parentNode && child.parentNode.removeChild) {
            child.parentNode.removeChild(child);
        }

        if (child) {
            child.parentNode = el;
            child.removedFromPage = false;
        }
    }

    // Empties the element, as setting its text or markup does: what it held has no parent any more
    function _clear(): void {
        el.kids.forEach((child: any) => {
            if (child && child.parentNode === el) {
                child.parentNode = null;
            }
        });
        el.kids.length = 0;
    }

    function _elementsOnly(): any[] {
        return el.kids.filter((child: any) => !child || child.nodeType !== 3);
    }

    const el: any = {
        id: id,
        tagName: (tagName || "").toUpperCase(),
        value: "",
        checked: false,
        disabled: false,
        open: false,
        style: _stubStyle(),
        attrs: attrs,
        kids: [] as any[],
        listeners: listeners,
        parentNode: null,
        scrollTop: 0,
        scrollHeight: 0,
        clientHeight: 0,
        scrolledIntoView: [] as any[],
        setAttribute: (name: string, value: any) => {
            attrs[name] = String(value);
        },
        getAttribute: (name: string) => (name in attrs ? attrs[name] : null),
        hasAttribute: (name: string) => name in attrs,
        removeAttribute: (name: string) => {
            delete attrs[name];
        },
        classList: {
            add: (...names: string[]) => {
                names.forEach((cls) => {
                    if (classes.indexOf(cls) === -1) {
                        classes.push(cls);
                    }
                });
            },
            remove: (...names: string[]) => {
                names.forEach((cls) => {
                    const idx = classes.indexOf(cls);
                    if (idx !== -1) {
                        classes.splice(idx, 1);
                    }
                });
            },
            contains: (cls: string) => classes.indexOf(cls) !== -1,
            toggle: (cls: string, force?: boolean) => {
                const on = force === undefined ? classes.indexOf(cls) === -1 : !!force;
                if (on) {
                    el.classList.add(cls);
                } else {
                    el.classList.remove(cls);
                }

                return on;
            }
        },
        appendChild: (child: any) => {
            const added = child && child.fragment ? child.kids.slice(0) : [ child ];
            added.forEach(_adopt);
            el.kids.push.apply(el.kids, added);
            if (child && child.fragment) {
                // A fragment's children move out of it, leaving it empty
                child.kids.length = 0;
            }

            return child;
        },
        insertBefore: (child: any, ref: any) => {
            if (child === ref) {
                // Before itself: where it already is
                return child;
            }

            _adopt(child);
            const idx = el.kids.indexOf(ref);
            el.kids.splice(idx === -1 ? el.kids.length : idx, 0, child);

            return child;
        },
        removeChild: (child: any) => {
            const idx = el.kids.indexOf(child);
            if (idx === -1) {
                // As a real element throws, rather than remove whichever child is last
                throw new Error("NotFoundError: the node to be removed is not a child of this node");
            }

            el.kids.splice(idx, 1);
            child.parentNode = null;
            // One of the page's own elements, taken out of it, is no longer in the document
            child.removedFromPage = true;

            return child;
        },
        remove: () => {
            if (el.parentNode) {
                el.parentNode.removeChild(el);
            }
        },
        addEventListener: (type: string, fn: (evt: any) => void, options?: any) => _listen(listeners, type, fn, options),
        removeEventListener: (type: string, fn: (evt: any) => void) => _unlisten(listeners, type, fn),
        // The document's capture listeners, then capture from the top down to this element, then bubble
        // back up, then the document's own -- as a real event goes from the document and back to it
        dispatchEvent: (evt: any) => {
            const path: any[] = [];
            for (let node = el; node; node = node.parentNode) {
                path.push(node);
            }

            if (!evt.target) {
                // A real Event (as the page fires with `new Event`) has a read-only target until dispatched
                Object.defineProperty(evt, "target", { value: el, configurable: true, writable: true });
            }

            // The document hears only an event on an element it holds -- not one detached, or never added
            const doc = (globalThis as any).document;
            const inDocument = !!doc && !!doc.listeners && (!doc.holds || doc.holds(path[path.length - 1]));
            if (inDocument) {
                _fire(doc, evt, true);
            }

            for (let lp = path.length - 1; lp >= 0 && !evt.propagationStopped; lp--) {
                _fire(path[lp], evt, true);
            }

            // An event that does not bubble (focus, blur) is heard on its target alone on the way up
            for (let lp = 0; lp < path.length && !evt.propagationStopped && (lp === 0 || evt.bubbles !== false); lp++) {
                _fire(path[lp], evt, false);
            }

            if (inDocument && !evt.propagationStopped && evt.bubbles !== false) {
                _fire(doc, evt, false);
            }

            return !evt.defaultPrevented;
        },
        click: () => el.dispatchEvent(stubEvent("click")),
        // As a browser moves focus: the element losing it hears blur then focusout, while nothing has
        // focus, and this one then hears focus and focusin -- each naming the other as relatedTarget
        focus: () => {
            const doc = (globalThis as any).document;
            if (!doc || doc.activeElement === el || !_focusable(el, doc)) {
                return;
            }

            // Nothing had focus while the body has it, which hears no blur
            const previous = doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : null;
            if (previous && previous.dispatchEvent) {
                doc.activeElement = doc.body || null;
                previous.dispatchEvent(stubEvent("blur", { bubbles: false, relatedTarget: el }));
                previous.dispatchEvent(stubEvent("focusout", { relatedTarget: el }));
            }

            doc.activeElement = el;
            el.dispatchEvent(stubEvent("focus", { bubbles: false, relatedTarget: previous || null }));
            el.dispatchEvent(stubEvent("focusin", { relatedTarget: previous || null }));
        },
        matches: (selector: string) => _matches(el, selector),
        closest: (selector: string) => {
            for (let node = el; node && node.matches; node = node.parentNode) {
                if (node.matches(selector)) {
                    return node;
                }
            }

            return null;
        },
        contains: (node: any) => {
            for (let current = node; current; current = current.parentNode) {
                if (current === el) {
                    return true;
                }
            }

            return false;
        },
        querySelectorAll: (selector: string) => {
            const found: any[] = [];
            const visit = (node: any) => {
                (node.kids || []).forEach((child: any) => {
                    if (child && child.matches && child.matches(selector)) {
                        found.push(child);
                    }

                    if (child) {
                        visit(child);
                    }
                });
            };
            visit(el);

            return found;
        },
        querySelector: (selector: string) => el.querySelectorAll(selector)[0] || null,
        scrollIntoView: (options?: any) => {
            el.scrolledIntoView.push(options);
        }
    };

    Object.defineProperty(el, "textContent", {
        configurable: true,
        get: () => text,
        set: (value: string) => {
            text = value;
            _clear();
        }
    });
    Object.defineProperty(el, "innerHTML", {
        configurable: true,
        get: () => html,
        set: (value: string) => {
            html = value;
            _clear();
        }
    });
    Object.defineProperty(el, "className", {
        get: () => classes.join(" "),
        set: (value: string) => {
            classes.length = 0;
            String(value || "").split(/\s+/).filter(Boolean).forEach((cls) => classes.push(cls));
        }
    });
    // Elements only, as a real element's are: its text nodes are among `kids` alone
    Object.defineProperty(el, "children", { get: _elementsOnly });
    Object.defineProperty(el, "parentElement", { get: () => el.parentNode });
    Object.defineProperty(el, "childElementCount", { get: () => _elementsOnly().length });
    Object.defineProperty(el, "firstElementChild", { get: () => _elementsOnly()[0] || null });

    return el;
}

/**
 * Whether focus() can move focus to `el`, as a browser decides: not while it is disabled, hidden
 * (itself or inside something hidden), or outside the document.
 */
function _focusable(el: any, doc: any): boolean {
    if (el.disabled) {
        return false;
    }

    let top = el;
    for (let node = el; node; node = node.parentNode) {
        if (node.hasAttribute && node.hasAttribute("hidden")) {
            return false;
        }

        top = node;
    }

    return !doc.holds || doc.holds(top);
}

/** A text node: just its text, read the way {@link textOf} reads an element's. */
export function stubTextNode(text: string): any {
    return { nodeType: 3, textContent: String(text), kids: [] as any[] };
}

/**
 * The text of an element and everything under it that the page shows on screen: without the text
 * that is there for a screen reader only (`.sr-only`).
 */
export function shownTextOf(el: any): string {
    if (!el || (el.classList && el.classList.contains("sr-only"))) {
        return "";
    }

    return (el.textContent || "") + (el.kids || []).map(shownTextOf).join("");
}

/** The text of an element and everything under it, the way a page would show it. */
export function textOf(el: any): string {
    if (!el) {
        return "";
    }

    return (el.textContent || "") + (el.kids || []).map(textOf).join("");
}

/**
 * A stand-in `document` for code that builds elements while it runs. `getElementById` reads the same
 * registry as {@link uxDom} -- creating a missing element when `createMissing` is set, as the page's
 * `./dom` needs when it loads -- and document-level listeners are kept so a test can fire them.
 */
export function stubDocument(registry?: { [id: string]: any }, createMissing?: boolean): any {
    const ids = registry || {};
    const listeners: { [type: string]: IListener[] } = {};
    const root = stubElement("html", "html");
    const doc: any = {
        body: stubElement("body", "body"),
        documentElement: root,
        // What the results keep pinned to the bottom: they scroll with the page
        scrollingElement: root,
        activeElement: null,
        listeners: listeners,
        createElement: (tag: string) => stubElement("", tag),
        createTextNode: stubTextNode,
        createDocumentFragment: () => {
            const fragment: any = { fragment: true, kids: [] as any[] };
            fragment.appendChild = (child: any) => {
                fragment.kids.push(child);
            };

            return fragment;
        },
        getElementById: (id: string) => ids[id] || (createMissing ? (ids[id] = stubElement(id)) : null),
        // Whether `top`, the outermost of an element's ancestors, is in the document: its root or body,
        // or one of the page's elements found by id, which stand for what the page's markup holds
        holds: (top: any) => top === doc.body || top === root || (!top.removedFromPage && Object.keys(ids).some((id) => ids[id] === top)),
        addEventListener: (type: string, fn: (evt: any) => void, options?: any) => _listen(listeners, type, fn, options),
        removeEventListener: (type: string, fn: (evt: any) => void) => _unlisten(listeners, type, fn)
    };

    return doc;
}

/**
 * Installs a {@link stubDocument} as the global `document` and returns what puts the previous one
 * back. Meant for a beforeEach/afterEach pair: nothing outside the test should see a document.
 */
export function useStubDocument(registry?: { [id: string]: any }): { document: any, restore: () => void } {
    const g = globalThis as any;
    const had = Object.prototype.hasOwnProperty.call(g, "document");
    const previous = g.document;
    const doc = stubDocument(registry);
    g.document = doc;

    return {
        document: doc,
        restore: () => {
            if (had) {
                g.document = previous;
            } else {
                delete g.document;
            }
        }
    };
}

/**
 * `./dom` looks every element it exports up from `document` once, as it loads, and node has no
 * `document`. This hands it the smallest stand-in that lets it load -- one plain object per id,
 * created on demand -- and takes `document` away again straight afterwards so nothing else in the
 * process can mistake this for a browser. The objects live in a registry on `globalThis` because
 * `./dom` loads once per process, for whichever test file gets there first: every file that needs
 * them has to read the same objects back, whoever created them.
 */
export function uxDom(): { [id: string]: any } {
    const g = globalThis as any;
    const registry = g.__tripwireUxDomStub || (g.__tripwireUxDomStub = {});
    const hadDocument = !!g.document;

    if (!hadDocument) {
        g.document = {
            body: null,
            getElementById: (id: string) => registry[id] || (registry[id] = stubElement(id))
        };
    }

    try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        require("../../../src/ux/browser/ui/dom");
    } finally {
        if (!hadDocument) {
            delete g.document;
        }
    }

    return registry;
}
