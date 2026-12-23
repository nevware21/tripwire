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
import { execFile } from "child_process";
import { replaceAnsi } from "@nevware21/chromacon";

const RUNNER_DIR = path.resolve(__dirname, "../../..");

/** The CLI as it is built, and so with what its pages load beside it. */
export const BUILT_CLI = path.resolve(RUNNER_DIR, "../../core/bin/tripwire.js");

export interface ICliRun {
    exitCode: number;
    out: string;
    err: string;

    /** Both, for what may be in either and for the message of an assertion. */
    text: string;
}

/**
 * A throwaway project that has this repository's tripwire installed, for the built CLI to run in a process of
 * its own.
 */
export interface IBuiltCliProject {
    /** Its real path, as the CLI prints paths from its working directory. */
    dir: string;

    /** Writes one of its files, and gives its path. */
    write(name: string, text: string): string;

    run(args: string[]): Promise<ICliRun>;

    remove(): void;
}

/** Where puppeteer is installed, or "" when it is not. */
export function findPuppeteer(): string {
    try {
        return path.dirname(require.resolve("puppeteer/package.json"));
    } catch (e) {
        return "";
    }
}

/** Whether a run could not start Chrome, as on a machine that has none. */
export function hasNoChrome(run: ICliRun): boolean {
    return /Puppeteer found no Chrome|Chrome could not be started/.test(run.text);
}

/**
 * Creates one, with a tsconfig that compiles its test files.
 * @param name - Of its folder, in the temp folder.
 * @param puppeteer - Where puppeteer is, for one that runs tests in a browser.
 */
export function createBuiltCliProject(name: string, puppeteer?: string): IBuiltCliProject {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-" + name + "-")));
    const links: string[] = [];

    function write(file: string, text: string): string {
        const full = path.join(dir, file);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, text, "utf8");

        return full;
    }

    function link(target: string, file: string) {
        const full = path.join(dir, "node_modules", file);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.symlinkSync(target, full, "junction");
        links.push(full);
    }

    link(path.dirname(require.resolve("@nevware21/tripwire/package.json")), "@nevware21/tripwire");
    if (puppeteer) {
        link(puppeteer, "puppeteer");
    }

    write("tsconfig.json", JSON.stringify({
        compilerOptions: { target: "es2018", module: "commonjs", esModuleInterop: true, skipLibCheck: true, types: [], lib: [ "es2018" ] },
        include: [ "test/**/*.ts" ]
    }));

    return {
        dir: dir,
        write: write,
        run: (args) => new Promise((resolve) => {
            execFile(process.execPath, [ BUILT_CLI ].concat(args), { cwd: dir, maxBuffer: 16 * 1024 * 1024, timeout: 150000 }, (error: any, stdout, stderr) => {
                const out = replaceAnsi(stdout, "");
                const err = replaceAnsi(stderr, "");

                resolve({ exitCode: error ? (typeof error.code === "number" ? error.code : -1) : 0, out: out, err: err, text: out + "\n" + err });
            });
        }),
        remove: () => {
            // The links first, so that removing the folder can never reach what they point at
            links.forEach((file) => fs.unlinkSync(file));
            fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
        }
    };
}
