/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { TestTarget } from "@nevware21/tripwire";
import { BrowserUiStyle } from "../ux/types/BrowserUiStyle";
import { IBrowserUiTheme } from "../ux/types/BrowserUiTheme";
import { IFsEntry } from "../ux/interfaces/IFsEntry";

/**
 * Browser UX provider contract consumed by the runner package.
 */
export interface IRunnerUxProvider {
    // `theme` is the run's (`--browser-theme` over the config files' `browserTheme`) and `chosen`
    // the project's choices from the page's Appearance panel, which win over it; a provider may
    // ignore either
    createBrowserRunnerHtml(target: TestTarget, style: BrowserUiStyle, theme?: IBrowserUiTheme, chosen?: IBrowserUiTheme): string;
    // `theme` is the one to draw the listing in: the run's, with the Appearance choices over it
    createFsDirListingHtml(style: BrowserUiStyle, relativePath: string, entries: IFsEntry[], extraHtml?: string, theme?: IBrowserUiTheme): string;
    // The server's help page (/__tripwire__/help), in the listing's theme; a provider without one
    // has no help page, and the root listing no link to it
    createHelpHtml?: (style: BrowserUiStyle, theme?: IBrowserUiTheme) => string;
    createTestFrameHtml?: (target: TestTarget, style: BrowserUiStyle, moduleScriptUrls: string[]) => string;
    faviconIco?: string;
}
