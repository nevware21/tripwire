/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { arrForEach } from "@nevware21/ts-utils";
import { statusEl, runBtn, finishBtn, reloadBtn, scopeSelect, targetSelect, clearScopeBtn, resultsEl, filesItem, helpItem } from "./dom";
import { fitToolbar } from "./overflow";
import { payload as getPayload, running as getRunning, lastResult as getLastResult, completed as getCompleted } from "./state";

export function setStatus(value: any) {
    if (statusEl) {
        statusEl.textContent = value;
    }
}

// Whether the results' "run again" buttons are disabled, so they are only gone over when that changes
var _rerunsDisabled = false;

/**
 * Disables or enables one of the menu's links to the server's own pages. Disabled, it keeps its
 * place in the menu, as Finish does, but loses its href -- kept in data-href to give back -- so no
 * click of any kind (a middle click, which the menu never sees, too) opens a page there is no server
 * to serve.
 */
function _setLinkDisabled(link: HTMLAnchorElement, disabled: boolean) {
    if (disabled && link.hasAttribute("href")) {
        link.setAttribute("data-href", link.getAttribute("href") || "");
        link.removeAttribute("href");
    } else if (!disabled && link.hasAttribute("data-href")) {
        link.setAttribute("href", link.getAttribute("data-href") || "");
        link.removeAttribute("data-href");
    }

    link.setAttribute("aria-disabled", disabled ? "true" : "false");
}

export function setButtonsState() {
    const payload = getPayload;
    const running = getRunning;
    const lastResult = getLastResult;
    const completed = getCompleted;

    if (runBtn) {
        if (running) {
            runBtn.disabled = false;
            runBtn.textContent = "Stop";
            runBtn.classList.add("stop-mode");
        } else if (lastResult) {
            runBtn.disabled = !payload || completed;
            runBtn.textContent = "Run Again";
            runBtn.classList.remove("stop-mode");
        } else {
            runBtn.disabled = !payload || completed;
            runBtn.textContent = "Run";
            runBtn.classList.remove("stop-mode");
        }
    }

    if (finishBtn) {
        // A menu item, so `aria-disabled` rather than the native attribute: a natively disabled
        // button cannot be focused, which would drop it out of the menu's arrow-key order and
        // leave a keyboard user unable to find out it is there at all. `_finishRun` guards the
        // action itself, and the menu swallows clicks on a disabled item.
        finishBtn.setAttribute("aria-disabled", (running || !lastResult || completed) ? "true" : "false");
    }

    if (reloadBtn) {
        // The same, for a server Finish has stopped
        reloadBtn.setAttribute("aria-disabled", completed ? "true" : "false");
    }

    // And the links to the server's file listing and its help, which it no longer serves
    arrForEach([ filesItem, helpItem ], function(link) {
        if (link) {
            _setLinkDisabled(link, !!completed);
        }
    });

    if (scopeSelect) {
        scopeSelect.disabled = running;
    }

    if (targetSelect) {
        // Switching target navigates away; doing that mid-run would abandon it silently, and once
        // Finish has stopped the server there is no page to go to.
        targetSelect.disabled = running || completed;
    }

    if (clearScopeBtn) {
        // Disabled when there is nothing to clear, which is also what tells the reader at a glance
        // whether this run is scoped to something or covers everything.
        clearScopeBtn.disabled = running || !(scopeSelect && scopeSelect.value);
    }

    if (resultsEl && !!completed !== _rerunsDisabled) {
        // Each result's "run again" too, while there is no server to run it -- and again should
        // Finish fail to reach the CLI
        _rerunsDisabled = !!completed;
        arrForEach(resultsEl.querySelectorAll(".rerun-btn"), function(btn: Element) {
            var rerun = btn as HTMLButtonElement;
            var label = rerun.getAttribute("data-rerun-label") || rerun.getAttribute("aria-label") || "";
            rerun.setAttribute("data-rerun-label", label);
            rerun.disabled = _rerunsDisabled;
            // Saying why, as a disabled button's name is all a screen reader -- or its title, which a
            // browser does not show on one -- has to go on
            var text = _rerunsDisabled ? label + " (unavailable: Finish has stopped the server)" : label;
            rerun.setAttribute("aria-label", text);
            rerun.title = text;
        });
    }

    // Run's label just changed width, and Target's lock is shown on its stand-in in the menu
    fitToolbar();
}
