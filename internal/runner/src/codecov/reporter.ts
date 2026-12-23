/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { brightCyan, gray } from "@nevware21/chromacon";
import { arrIndexOf } from "@nevware21/ts-utils";
import { CoverageData, ICoverageReporter } from "./interfaces";
import { _logLine } from "../execute/runLog";
import { _buildReporterArgs, _spawnNycReport } from "./nycReport";

// The name nyc's json reporter gives the file too, and the one the tools that merge coverage look for
const _COVERAGE_FILE = "coverage-final.json";

/**
 * nyc-backed {@link ICoverageReporter}.
 *
 * - Runs `nyc report --reporter <name>` (one pair per configured reporter, default `text`)
 *   to produce a per-run summary, in `<coverage folder>/<target>/report`.
 * - Writes `coverage-final.json` to `<coverage folder>/<target>/`, with the positions nyc mapped back
 *   to the source files: the page counts those of the compiled code it ran, and not everything that
 *   reads the file follows the maps that came with them.
 */
export class NycCoverageReporter implements ICoverageReporter {
    private readonly _reporters: string[];
    private readonly _dir: string;

    /**
     * @param reporters - nyc's reporters to run, `text` when there are none.
     * @param dir - The coverage folder, `coverage` when there is none.
     */
    constructor(reporters?: string[], dir?: string) {
        this._reporters = reporters && reporters.length ? reporters : ["text"];
        this._dir = dir || "coverage";
    }

    write(coverage: CoverageData, cwd: string, target: string): void {
        const targetFolder = target === "worker" ? "worker" : "browser";
        const coverageDir = path.resolve(cwd, this._dir, targetFolder);
        const reportDir = path.join(coverageDir, "report");
        const coverageFile = path.join(coverageDir, _COVERAGE_FILE);
        const reportFile = path.join(reportDir, _COVERAGE_FILE);
        let rawDir = "";

        try {
            // eslint-disable-next-line security/detect-non-literal-fs-filename
            fs.mkdirSync(coverageDir, { recursive: true });

            // An earlier run's is never taken for this one's
            fs.rmSync(coverageFile, { force: true });
            fs.rmSync(reportFile, { force: true });

            rawDir = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-coverage-"));
            const rawFile = path.join(rawDir, _COVERAGE_FILE);
            // eslint-disable-next-line security/detect-non-literal-fs-filename
            fs.writeFileSync(rawFile, JSON.stringify(_stripSourcesContent(coverage)), "utf8");

            const wantsJson = arrIndexOf(this._reporters, "json") !== -1;
            _runNycReport(cwd, rawDir, reportDir, targetFolder, wantsJson ? this._reporters : this._reporters.concat("json"));

            // eslint-disable-next-line security/detect-non-literal-fs-filename
            if (fs.existsSync(reportFile)) {
                fs.copyFileSync(reportFile, coverageFile);
                if (!wantsJson) {
                    fs.rmSync(reportFile, { force: true });
                }
            } else {
                // nyc is missing, or failed, and has said so
                fs.copyFileSync(rawFile, coverageFile);
                console.warn("The positions in the " + targetFolder + " coverage file are those of the compiled code: mapping them back to the source files takes nyc.");
            }

            _logLine(gray("Wrote coverage:"), brightCyan(coverageFile));
        } catch (e: any) {
            console.warn(
                "Failed to write " + targetFolder + " coverage file: " +
                (e && e.message ? e.message : String(e))
            );
        } finally {
            if (rawDir) {
                fs.rmSync(rawDir, { recursive: true, force: true });
            }
        }
    }
}

/*
 * ---------------------------------------------------------------------------
 * Helpers
 * ---------------------------------------------------------------------------
 */

/**
 * Removes `sourcesContent` from each entry's `inputSourceMap`: nyc needs only the positions, and without
 * nyc the file is written as it is here.
 *
 * `merge-coverage` applies a `/\/\/.* /gm` regex to strip JS comments from the
 * JSON before parsing it.  When `sourcesContent` embeds raw TypeScript that
 * contains `//` comments, the regex strips from the `//` to the physical
 * end-of-line, leaving an unclosed JSON string.  The subsequent JSON.parse then
 * hits a literal 0x0A newline byte — the "Bad control character" error.
 *
 * Removing only `sourcesContent` keeps the `mappings` / `sources` intact so
 * that source-map based line-number remapping still works.
 */
function _stripSourcesContent(coverage: CoverageData): CoverageData {
    const result: CoverageData = {};
    const keys = Object.keys(coverage || {});

    for (let lp = 0; lp < keys.length; lp++) {
        const key = keys[lp];
        const entry = coverage[key];

        if (entry && entry.inputSourceMap && entry.inputSourceMap.sourcesContent) {
            const sanitizedMap: any = {};
            const mapKeys = Object.keys(entry.inputSourceMap);
            for (let mp = 0; mp < mapKeys.length; mp++) {
                if (mapKeys[mp] !== "sourcesContent") {
                    sanitizedMap[mapKeys[mp]] = entry.inputSourceMap[mapKeys[mp]];
                }
            }

            const sanitizedEntry: any = {};
            const entryKeys = Object.keys(entry);
            for (let ep = 0; ep < entryKeys.length; ep++) {
                sanitizedEntry[entryKeys[ep]] =
                    entryKeys[ep] === "inputSourceMap" ? sanitizedMap : entry[entryKeys[ep]];
            }

            result[key] = sanitizedEntry;
        } else {
            result[key] = entry;
        }
    }

    return result;
}

function _runNycReport(cwd: string, rawDir: string, reportDir: string, targetFolder: string, reporters: string[]): void {
    _spawnNycReport(cwd, [
        "--temp-dir", rawDir,
        "--report-dir", reportDir,
        ..._buildReporterArgs(reporters),
        "--include", "**/*",
        "--exclude", "**/test/src/**",
        "--exclude", "**/tests/**",
        "--exclude", "**/test/build-es5/test/**",
        "--exclude", "**/*.test.*",
        "--exclude", "**/*.spec.*",
        "--exclude", "**/node_modules/**",
        "--all=false"
    ], targetFolder + " coverage");
}
