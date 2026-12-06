/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { assert } from "@nevware21/tripwire";
import { createAppearancePanel, IAppearancePanel, themeCandidates } from "../../../src/ux/browser/ui/appearance";
import { stubElement, stubEvent, useStubDocument } from "../support/uxDom";

/**
 * The Appearance panel the actions menu opens: a searchable theme combobox, the color-blind toggle and
 * the zoom, as stand-in elements arranged as runner.html arranges them. The page's settings are the
 * app shell's attributes, as the server draws them; what the panel keeps is what `fetch` is sent.
 */
describe("ux appearance", () => {
    const g = globalThis as any;
    let restoreDocument: () => void;
    let doc: any;
    let shell: any;
    let sent: any[];
    let orgFetch: PropertyDescriptor | undefined;
    let orgLocation: PropertyDescriptor | undefined;

    interface IPage {
        item: any;
        button: any;
        panel: any;
        themeInput: any;
        themeList: any;
        colorblindToggle: any;
        zoomOut: any;
        zoomIn: any;
        zoomReset: any;
        zoomValue: any;
        outside: any;
        fits: number;
        appearance: IAppearancePanel;
    }

    function setup(): IPage {
        const page: any = {
            item: stubElement("appearanceItem", "button"),
            button: stubElement("actionsBtn", "button"),
            panel: stubElement("appearancePanel", "div"),
            themeInput: stubElement("themeInput", "input"),
            themeList: stubElement("themeList", "div"),
            colorblindToggle: stubElement("colorblindToggle", "input"),
            zoomOut: stubElement("zoomOutBtn", "button"),
            zoomIn: stubElement("zoomInBtn", "button"),
            zoomReset: stubElement("zoomResetBtn", "button"),
            zoomValue: stubElement("zoomValue", "output"),
            outside: stubElement("results", "div"),
            fits: 0
        };
        page.panel.setAttribute("hidden", "");
        [ "themeInput", "themeList", "colorblindToggle", "zoomOut", "zoomValue", "zoomIn", "zoomReset" ].forEach((name) => {
            page.panel.appendChild(page[name]);
        });
        // In the page, as they are: what is outside the document takes no focus
        shell.appendChild(page.item);
        shell.appendChild(page.button);
        shell.appendChild(page.panel);
        shell.appendChild(page.outside);

        page.appearance = createAppearancePanel({
            item: page.item,
            button: page.button,
            panel: page.panel,
            themeInput: page.themeInput,
            themeList: page.themeList,
            colorblindToggle: page.colorblindToggle,
            zoomOut: page.zoomOut,
            zoomIn: page.zoomIn,
            zoomReset: page.zoomReset,
            zoomValue: page.zoomValue,
            onZoom: () => {
                page.fits++;
            }
        });

        return page;
    }

    /** The page as the server would draw it: the run's defaults, then what it is drawn in. */
    function drawn(attrs: { [name: string]: string }, zoom?: string): void {
        Object.keys(attrs).forEach((name) => {
            shell.setAttribute(name, attrs[name]);
        });

        if (zoom) {
            shell.style.setProperty("--ui-zoom", zoom);
        }
    }

    function tick(): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, 0));
    }

    function key(el: any, name: string): any {
        const evt = stubEvent("keydown", { key: name });
        el.dispatchEvent(evt);

        return evt;
    }

    function type(input: any, value: string): void {
        input.value = value;
        input.dispatchEvent(stubEvent("input"));
    }

    /** The theme list's rows, with a "*" in front of the highlighted one, or [] while it is closed. */
    function rows(page: IPage): string[] {
        if (!page.themeList.classList.contains("open")) {
            return [];
        }

        return page.themeList.querySelectorAll(".autocomplete-item").map((row: any) => {
            const text = (row.kids[0].textContent || "") + row.kids[0].kids.map((part: any) => part.textContent).join("");
            return (row.classList.contains("active") ? "*" : "") + text;
        });
    }

    /** What the panel sent the server to keep, in order. */
    function kept(): any[] {
        return sent.map((post) => post.body);
    }

    beforeEach(() => {
        shell = stubElement("appShell", "div");
        const installed = useStubDocument({ appShell: shell });
        doc = installed.document;
        restoreDocument = installed.restore;
        sent = [];
        orgFetch = Object.getOwnPropertyDescriptor(g, "fetch");
        orgLocation = Object.getOwnPropertyDescriptor(g, "location");
        Object.defineProperty(g, "location", { configurable: true, writable: true, value: { href: "http://127.0.0.1:4100/__tripwire__/worker" } });
        Object.defineProperty(g, "fetch", {
            configurable: true,
            writable: true,
            value: (url: string, init: any) => {
                sent.push({ url: url, body: JSON.parse(init.body).choices });
                return Promise.resolve({ ok: true });
            }
        });
    });

    afterEach(async () => {
        // A choice still waiting to be sent goes to this test's stand-in fetch, not the next test's
        await tick();
        restoreDocument();
        [ [ "fetch", orgFetch ], [ "location", orgLocation ] ].forEach((entry: any[]) => {
            if (entry[1]) {
                Object.defineProperty(g, entry[0], entry[1]);
            } else {
                delete g[entry[0]];
            }
        });
    });

    it("shows each setting as the server drew the page, and sends nothing for it", () => {
        drawn({ "data-theme": "dark", "data-scheme": "dark", "data-vision": "colorblind" }, "1.25");

        const page = setup();

        assert.equal(page.themeInput.value, "Dark");
        assert.isTrue(page.colorblindToggle.checked);
        assert.equal(page.zoomValue.textContent, "125%");
        assert.equal(page.zoomReset.getAttribute("aria-disabled"), "false", "there is a zoom to go back from");
        assert.equal(page.zoomReset.getAttribute("title"), "Back to 100%");
        assert.deepEqual(sent, []);
    });

    it("selects the theme's name as it opens, so typing starts a new search rather than adding to it", async () => {
        const page = setup();
        let selected = 0;
        page.themeInput.select = () => {
            selected++;
        };

        page.item.click();
        await tick();
        assert.equal(selected, 1);
        assert.equal(page.themeInput.value, "System");
    });

    it("writes the zoom read-out, a live region, only when it changes, so opening the panel announces nothing", async () => {
        const page = setup();
        let writes = 0;
        let shown = page.zoomValue.textContent;
        Object.defineProperty(page.zoomValue, "textContent", {
            configurable: true,
            get: () => shown,
            set: (value: string) => {
                writes++;
                shown = value;
            }
        });

        page.item.click();
        await tick();
        page.appearance.close(false);
        page.item.click();
        await tick();
        assert.equal(writes, 0, "the same zoom each time");

        page.zoomIn.click();
        assert.equal(shown, "110%");
        assert.equal(writes, 1);
    });

    it("opens from its menu entry once the menu has closed, with focus on the theme and its list still closed", async () => {
        const page = setup();

        page.item.click();
        assert.isTrue(page.panel.hasAttribute("hidden"), "not while the menu is still handling the click");

        await tick();
        assert.isTrue(page.appearance.isOpen());
        assert.equal(doc.activeElement, page.themeInput);
        assert.equal(page.item.getAttribute("aria-expanded"), "true");

        // Focus alone, as the panel opening gives it, does not open the list
        page.themeInput.dispatchEvent(stubEvent("focus"));
        assert.notEqual(page.themeInput.getAttribute("aria-expanded"), "true", "the list waits to be asked for");
        assert.deepEqual(rows(page), []);
    });

    it("lists every theme on ArrowDown with the current one highlighted, and searches them as letters are typed", () => {
        const page = setup();
        page.appearance.open();

        key(page.themeInput, "ArrowDown");
        assert.deepEqual(rows(page), [ "*System", "Light", "Dark", "Low light" ]);
        assert.equal(page.themeInput.getAttribute("aria-expanded"), "true");

        type(page.themeInput, "light");
        assert.deepEqual(rows(page), [ "*Light", "Low light" ]);

        type(page.themeInput, "warm");
        assert.deepEqual(rows(page), [ "*Low light" ], "by a keyword too");
    });

    it("applies the theme picked from the list and sends it to keep, and Escape closes the list before the panel", () => {
        const page = setup();
        page.appearance.open();

        type(page.themeInput, "lo");
        key(page.themeInput, "Enter");

        assert.equal(shell.getAttribute("data-theme"), "dim");
        assert.equal(shell.getAttribute("data-scheme"), "dark");
        assert.deepEqual(kept(), [ { scheme: "dim" } ]);
        assert.equal(sent[0].url, "http://127.0.0.1:4100/api/ui-settings");
        assert.equal(page.themeInput.value, "Low light");
        assert.deepEqual(rows(page), [], "the list closes");
        assert.isTrue(page.appearance.isOpen(), "the panel stays open");

        key(page.themeInput, "ArrowDown");
        assert.deepEqual(rows(page), [ "System", "Light", "Dark", "*Low light" ], "reopened on the whole choice, the current one highlighted");
        const escape = key(page.themeInput, "Escape");
        assert.deepEqual(rows(page), []);
        assert.isTrue(page.appearance.isOpen(), "the first Escape only closes the list");
        assert.isFalse(escape.defaultPrevented);

        key(page.themeInput, "Escape");
        assert.isFalse(page.appearance.isOpen(), "the second closes the panel");
        assert.equal(doc.activeElement, page.button, "and puts focus back on the menu button");
        assert.equal(page.item.getAttribute("aria-expanded"), "false");
    });

    it("closes the theme list when focus leaves the box, so it never lies over the next control", () => {
        const page = setup();
        page.appearance.open();
        key(page.themeInput, "ArrowDown");
        assert.equal(rows(page).length, 4);

        page.themeInput.dispatchEvent(stubEvent("blur"));

        assert.deepEqual(rows(page), []);
        assert.equal(page.themeInput.getAttribute("aria-expanded"), "false");
        assert.isTrue(page.appearance.isOpen(), "the panel itself stays");
    });

    it("lists every theme while the box holds the current one's name, and the search's otherwise", () => {
        setup();

        assert.deepEqual(themeCandidates("System").map((row) => row.label), [ "System", "Light", "Dark", "Low light" ]);
        assert.deepEqual(themeCandidates("").map((row) => row.value), [ "System", "Light", "Dark", "Low light" ]);
        assert.deepEqual(themeCandidates("dar").map((row) => row.value), [ "Dark" ]);
    });

    it("applies a theme typed out in full by name or id, and puts anything else back", async () => {
        const page = setup();

        page.themeInput.value = "dark";
        page.themeInput.dispatchEvent(stubEvent("change"));
        assert.equal(shell.getAttribute("data-theme"), "dark");
        assert.equal(page.themeInput.value, "Dark");

        page.themeInput.value = "  low LIGHT ";
        page.themeInput.dispatchEvent(stubEvent("change"));
        assert.equal(shell.getAttribute("data-theme"), "dim");

        page.themeInput.value = "neon";
        page.themeInput.dispatchEvent(stubEvent("change"));
        assert.equal(shell.getAttribute("data-theme"), "dim", "unchanged");
        assert.equal(page.themeInput.value, "Low light", "and the box shows the theme in use again");
        await tick();
        assert.deepEqual(kept(), [ { scheme: "dark" }, { scheme: "dim" } ]);
    });

    it("turns the color-blind palette on and off from its checkbox", async () => {
        const page = setup();
        assert.isFalse(page.colorblindToggle.checked);

        page.colorblindToggle.checked = true;
        page.colorblindToggle.dispatchEvent(stubEvent("change"));
        assert.equal(shell.getAttribute("data-vision"), "colorblind");

        page.colorblindToggle.checked = false;
        page.colorblindToggle.dispatchEvent(stubEvent("change"));
        assert.isFalse(shell.hasAttribute("data-vision"));
        await tick();
        assert.deepEqual(kept(), [ { vision: "colorblind" }, { vision: "standard" } ]);
    });

    it("zooms in and out a step at a time, refitting the page each time, and sends the zoom to keep", async () => {
        const page = setup();
        assert.equal(page.zoomValue.textContent, "100%");
        assert.equal(page.zoomReset.getAttribute("aria-disabled"), "true", "nothing to reset");

        page.zoomIn.click();
        assert.equal(page.zoomValue.textContent, "110%");
        assert.equal(shell.style.getPropertyValue("--ui-zoom"), "1.1");
        assert.equal(page.fits, 1);
        assert.equal(page.zoomReset.getAttribute("aria-disabled"), "false");

        page.zoomOut.click();
        page.zoomOut.click();
        assert.equal(page.zoomValue.textContent, "90%");

        page.zoomReset.click();
        assert.equal(page.zoomValue.textContent, "100%");
        assert.equal(page.fits, 4);
        await tick();
        assert.deepEqual(kept(), [ { zoom: 110 }, { zoom: 100 } ], "the first, then the last of those made while it was on its way -- which the server forgets, as the run's");
    });

    it("stops at either end with the button still focusable, but doing nothing", () => {
        drawn({}, "0.5");
        const page = setup();
        assert.equal(page.zoomOut.getAttribute("aria-disabled"), "true");
        assert.isFalse(page.zoomOut.disabled, "never natively disabled, which would drop a keyboard's focus");

        page.zoomOut.click();
        assert.equal(page.zoomValue.textContent, "50%");
        assert.equal(page.fits, 0);

        shell.style.setProperty("--ui-zoom", "2.5");
        page.zoomIn.click();
        assert.equal(page.zoomValue.textContent, "300%");
        assert.equal(page.zoomIn.getAttribute("aria-disabled"), "true");
        page.zoomIn.click();
        assert.equal(page.zoomValue.textContent, "300%");
        assert.deepEqual(kept(), [ { zoom: 300 } ]);
    });

    it("steps on from a zoom the run set between two steps, and resets to the run's", async () => {
        drawn({ "data-default-zoom": "133" }, "1.33");
        const page = setup();
        assert.equal(page.zoomValue.textContent, "133%");
        assert.equal(page.zoomReset.getAttribute("aria-disabled"), "true");
        assert.equal(page.zoomReset.getAttribute("title"), "Back to 133%");

        page.zoomIn.click();
        assert.equal(page.zoomValue.textContent, "150%");

        page.zoomReset.click();
        assert.equal(page.zoomValue.textContent, "133%");
        await tick();
        assert.deepEqual(kept(), [ { zoom: 150 }, { zoom: 133 } ]);
    });

    it("steps the zoom from what the page shows", () => {
        drawn({ "data-theme": "dark", "data-scheme": "dark" }, "1.5");
        const page = setup();
        page.appearance.open();
        assert.equal(page.themeInput.value, "Dark");
        assert.equal(page.zoomValue.textContent, "150%");

        page.zoomOut.click();
        assert.equal(page.zoomValue.textContent, "125%", "one step from what is shown");
    });

    it("closes on a click outside it, but not on one inside it", () => {
        const page = setup();
        page.appearance.open();

        page.zoomIn.click();
        assert.isTrue(page.appearance.isOpen());

        page.outside.click();
        assert.isFalse(page.appearance.isOpen());
        assert.equal(doc.activeElement, page.themeInput, "focus is left where the click put it, not moved back");
    });

    it("stays open for a press that began inside it, wherever the click it makes lands", () => {
        const page = setup();
        page.appearance.open();

        // A theme picked from a row hanging below the panel: the list closes as the press starts, and
        // the click is then made on what was under the row
        page.themeList.dispatchEvent(stubEvent("mousedown"));
        page.outside.click();
        assert.isTrue(page.appearance.isOpen());

        page.outside.dispatchEvent(stubEvent("mousedown"));
        page.outside.click();
        assert.isFalse(page.appearance.isOpen(), "a press and click outside it still closes it");
    });

    it("closes when focus leaves it, not while focus moves within it", async () => {
        const page = setup();
        page.appearance.open();

        page.zoomIn.focus();
        page.panel.dispatchEvent(stubEvent("focusout"));
        await tick();
        assert.isTrue(page.appearance.isOpen());

        page.outside.focus();
        page.panel.dispatchEvent(stubEvent("focusout"));
        await tick();
        assert.isFalse(page.appearance.isOpen());
    });

    it("closes its list and forgets an unfinished search when it closes", () => {
        drawn({ "data-theme": "light", "data-scheme": "light" });
        const page = setup();
        page.appearance.open();

        type(page.themeInput, "da");
        assert.deepEqual(rows(page), [ "*Dark" ]);

        page.appearance.close(false);
        assert.deepEqual(rows(page), []);
        assert.equal(page.themeInput.value, "Light");
        assert.equal(shell.getAttribute("data-theme"), "light");
    });

    it("copes with a page that has no panel", () => {
        const appearance = createAppearancePanel({
            item: null, button: null, panel: null, themeInput: null, themeList: null, colorblindToggle: null,
            zoomOut: null, zoomIn: null, zoomReset: null, zoomValue: null
        });

        appearance.open();
        appearance.close(true);
        assert.isFalse(appearance.isOpen());
    });
});
