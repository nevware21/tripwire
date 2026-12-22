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
import { createRequire } from "module";
import { assert, afterAll as selfAfterAll, beforeAll as selfBeforeAll } from "@nevware21/tripwire";
import { objHasOwnProperty } from "@nevware21/ts-utils";
import { DefaultConfigLoader, loadConfig, mergeConfigs } from "../../../src/config/loader";
import { ILoadedConfig } from "../../../src/interfaces/ILoadedConfig";
import { ITripwireConfig } from "../../../src/interfaces/ITripwireConfig";
import { parseBrowserTheme } from "../../../src/shared/browserTheme";

function loaded(config: any, filePath?: string): ILoadedConfig {
    return { filePath: filePath || "<test>", config: config as ITripwireConfig };
}

describe("config loader", () => {
    describe("mergeConfigs", () => {
        it("should return an empty object for no configs", () => {
            assert.deepEqual(mergeConfigs([]) as any, {});
        });

        it("should let a later config replace an earlier one's scalar values", () => {
            const merged: any = mergeConfigs([
                loaded({ timeout: 1000, target: "node" }),
                loaded({ timeout: 5000 })
            ]);

            assert.equal(merged.timeout, 5000, "the higher-priority value should win");
            assert.equal(merged.target, "node", "keys the later config does not set should survive");
        });

        it("should add a nearer config's allowedHosts to a farther one's", () => {
            const merged: any = mergeConfigs([ loaded({ allowedHosts: [ "tests" ] }), loaded({ allowedHosts: [ ".app.github.dev" ] }) ]);

            assert.deepEqual(merged.allowedHosts, [ "tests", ".app.github.dev" ]);
        });

        it("should merge browserTheme part by part, so a home config's color vision survives a project's zoom", () => {
            const merged: any = mergeConfigs([
                loaded({ browserTheme: "colorblind,dark" }),
                loaded({ browserTheme: [ "125%" ] }),
                loaded({ browserTheme: { scheme: "light" } })
            ]);

            assert.deepEqual(merged.browserTheme, { vision: "colorblind", scheme: "light", zoom: 125 });
        });

        it("should refuse a browserTheme that does not parse, naming the config file it is in", () => {
            // Configs come from the home folder and every folder up to the project's: once merged,
            // there would be no telling which one to fix
            assert.throws(() => mergeConfigs([ loaded({ browserTheme: "neon" }, "/home/me/.tripwirerc"), loaded({ browserTheme: "dark" }) ]),
                "Invalid browserTheme value in the tripwire config file '/home/me/.tripwirerc': unknown word \"neon\"");
            assert.throws(() => mergeConfigs([ loaded({ browserTheme: "dark" }), loaded({ browserTheme: [ "huge" ] }, "/project/.tripwirerc.js") ]),
                "Invalid browserTheme value in the tripwire config file '/project/.tripwirerc.js'");
            assert.equal((mergeConfigs([ loaded({ browserTheme: "dim" }) ]) as any).browserTheme, "dim", "a single level is left as it was written");
        });

        it("should refuse a browserStyle that is not one, naming the config file it is in", () => {
            assert.throws(() => mergeConfigs([ loaded({ browserStyle: "solarized" } as any, "/project/tripwire.config.json") ]),
                "Invalid browserStyle value in the tripwire config file '/project/tripwire.config.json': solarized (expected classic or slate)");
            assert.equal((mergeConfigs([ loaded({ browserStyle: "Slate" } as any) ]) as any).browserStyle, "Slate", "any case, which the run reads as slate");
        });

        it("should keep a farther browserTheme where a nearer config leaves it unset -- undefined, null or empty", () => {
            // As a JavaScript config gives for an environment variable that is not set
            [ undefined, null, "" ].forEach((unset) => {
                const merged: any = mergeConfigs([ loaded({ browserTheme: "colorblind,dark" }), loaded({ browserTheme: unset }) ]);
                assert.deepEqual(parseBrowserTheme(merged.browserTheme).theme, { vision: "colorblind", scheme: "dark" }, String(unset));
            });
        });

        it("should take a __proto__ key in a JSON config as nothing, never as the merged config's prototype", () => {
            const merged: any = mergeConfigs([ loaded(JSON.parse("{ \"timeout\": 10, \"__proto__\": { \"target\": \"browser\" } }")) ]);

            assert.equal(Object.getPrototypeOf(merged), Object.prototype);
            assert.isUndefined(merged.target);
            assert.equal(merged.timeout, 10);
        });

        it("should concatenate the array-valued keys rather than replacing them", () => {
            const merged: any = mergeConfigs([
                loaded({ grep: ["a"], ignore: ["x"], spec: ["one"], require: ["r1"] }),
                loaded({ grep: ["b"], ignore: ["y"], spec: ["two"], require: ["r2"] })
            ]);

            assert.deepEqual(merged.grep, ["a", "b"], "each level should be able to add to grep");
            assert.deepEqual(merged.ignore, ["x", "y"]);
            assert.deepEqual(merged.spec, ["one", "two"]);
            assert.deepEqual(merged.require, ["r1", "r2"]);
        });

        it("should take an array-valued key set to a single value as a list of one, in either order", () => {
            assert.deepEqual((mergeConfigs([ loaded({ grep: ["a"] }), loaded({ grep: "b" }) ]) as any).grep, ["a", "b"]);
            assert.deepEqual((mergeConfigs([ loaded({ grep: "a" }), loaded({ grep: ["b"] }) ]) as any).grep, ["a", "b"], "never the two run together as text");
            assert.deepEqual((mergeConfigs([ loaded({ allowedHosts: "tests" } as any), loaded({ allowedHosts: [ ".app.github.dev" ] }) ]) as any).allowedHosts,
                [ "tests", ".app.github.dev" ]);
            assert.deepEqual((mergeConfigs([ loaded({ allowedHosts: [ "tests", undefined, null, "", " " ] } as any) ]) as any).allowedHosts, [ "tests", undefined, null, "", " " ],
                "an unset or blank entry -- a JavaScript config's unset or empty environment variable -- is no error");
        });

        it("should refuse an allowedHosts entry that is not a host name, naming the config file it is in", () => {
            assert.throws(() => mergeConfigs([ loaded({ allowedHosts: [ "tests", 8080 ] } as any, "/home/me/.tripwirerc"), loaded({ allowedHosts: "box" } as any) ]),
                "Invalid allowedHosts entry in the tripwire config file '/home/me/.tripwirerc': an allowed host is a host name, not number");
            assert.throws(() => mergeConfigs([ loaded({ allowedHosts: ".com" } as any, "/project/.tripwirerc") ]),
                "Invalid allowedHosts entry in the tripwire config file '/project/.tripwirerc': \".com\" is a top-level domain");
        });

        it("should keep a farther list or browserStyle where a nearer config leaves it unset -- undefined, null or empty", () => {
            [ undefined, null, "" ].forEach((unset) => {
                const merged: any = mergeConfigs([
                    loaded({ browserStyle: "slate", allowedHosts: [ "tests" ], spec: [ "a.test.ts" ] } as any),
                    loaded({ browserStyle: unset, allowedHosts: unset, spec: unset } as any)
                ]);
                assert.equal(merged.browserStyle, "slate", String(unset));
                assert.deepEqual(merged.allowedHosts, [ "tests" ], String(unset));
                assert.deepEqual(merged.spec, [ "a.test.ts" ], String(unset));
            });

            assert.isFalse(objHasOwnProperty(mergeConfigs([ loaded({ browserStyle: null } as any) ]), "browserStyle"), "with nothing farther, nothing is set");
        });

        it("should not concatenate arrays under keys outside the array set", () => {
            const merged: any = mergeConfigs([
                loaded({ coverageReporters: ["text"] }),
                loaded({ coverageReporters: ["lcov"] })
            ]);

            assert.deepEqual(merged.coverageReporters, ["lcov"], "non-array-keys are replaced wholesale");
        });

        it("should preserve an explicit false rather than treating it as unset", () => {
            const merged: any = mergeConfigs([
                loaded({ bundle: true }),
                loaded({ bundle: false })
            ]);

            assert.isFalse(merged.bundle, "false must survive the merge");
        });

        it("should tolerate a loaded entry with no config object", () => {
            const merged: any = mergeConfigs([
                loaded(null),
                loaded({ timeout: 10 })
            ]);

            assert.equal(merged.timeout, 10);
        });
    });

    describe("loadConfig", () => {
        it("should merge whatever the injected loader returns, lowest priority first", () => {
            const merged: any = loadConfig("/anywhere", {
                load: () => [loaded({ timeout: 1, grep: ["low"] }), loaded({ timeout: 2, grep: ["high"] })]
            });

            assert.equal(merged.timeout, 2);
            assert.deepEqual(merged.grep, ["low", "high"]);
        });

        it("should pass the requested directory through to the loader", () => {
            let seen = "";

            loadConfig("/some/start/dir", {
                load: (startDir: string) => {
                    seen = startDir;
                    return [];
                }
            });

            assert.equal(seen, "/some/start/dir");
        });

        it("should return an empty config when the loader finds nothing", () => {
            assert.deepEqual(loadConfig("/anywhere", { load: () => [] }) as any, {});
        });
    });

    describe("DefaultConfigLoader", () => {
        // A real temp tree rather than a mocked fs: the ordering this asserts is a property of
        // the directory walk itself, which a mock would only restate.
        let root = "";

        selfBeforeAll(() => {
            root = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-cfg-"));
            fs.mkdirSync(path.join(root, "nested", "deeper"), { recursive: true });
            fs.writeFileSync(path.join(root, ".tripwirerc"), JSON.stringify({ timeout: 1000, target: "node" }), "utf8");
            fs.writeFileSync(path.join(root, "nested", ".tripwirerc"), JSON.stringify({ timeout: 2000 }), "utf8");
        });

        selfAfterAll(() => {
            if (root) {
                fs.rmSync(root, { recursive: true, force: true });
            }
        });

        it("should return the configs it finds ordered lowest priority first", () => {
            const found = new DefaultConfigLoader().load(path.join(root, "nested", "deeper"));
            const ours = found.filter((entry) => entry.filePath.indexOf(root) === 0);

            assert.equal(ours.length, 2, "both files in the temp tree should be found");
            assert.equal(path.dirname(ours[0].filePath), root, "the outer config comes first");
            assert.equal(path.dirname(ours[1].filePath), path.join(root, "nested"), "the closer config comes last");
        });

        it("should let the config closest to the start directory win once merged", () => {
            const merged: any = mergeConfigs(new DefaultConfigLoader().load(path.join(root, "nested", "deeper")));

            assert.equal(merged.timeout, 2000, "the nested config should override the outer one");
            assert.equal(merged.target, "node", "and inherit what it does not set");
        });

        it("should parse a config file containing comments", () => {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-cfg-jsonc-"));
            try {
                fs.writeFileSync(path.join(dir, ".tripwirerc"), "{\n  // a line comment\n  \"timeout\": 42 /* and a block one */\n}\n", "utf8");

                const found = new DefaultConfigLoader().load(dir).filter((entry) => entry.filePath.indexOf(dir) === 0);
                assert.equal(found.length, 1);
                assert.equal((found[0].config as any).timeout, 42);
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });

        it("should parse a config file that starts with a comment, or a byte order mark", () => {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-cfg-first-"));
            try {
                fs.mkdirSync(path.join(dir, "rc"));
                fs.writeFileSync(path.join(dir, "tripwire.config.json"), "// the settings\n{ \"timeout\": 42 }\n", "utf8");
                fs.writeFileSync(path.join(dir, "rc", ".tripwirerc"), "\uFEFF/* the settings */\r\n// and more\r\n{ \"slow\": 7 }\r\n", "utf8");

                const found = new DefaultConfigLoader().load(path.join(dir, "rc")).filter((entry) => entry.filePath.indexOf(dir) === 0);
                assert.deepEqual(found.map((entry) => entry.config), [ { timeout: 42 }, { slow: 7 } ]);
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });

        it("should keep what looks like a comment in a string", () => {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-cfg-strings-"));
            try {
                const config = { spec: [ "test/**/*.test.ts", "more/*/x/*.ts" ], env: "http://localhost:8080/a", quoted: "a \" // b", slash: "ends with \\" };
                const text = JSON.stringify(config, null, 4).replace("{\n", "{ // the options /* of\n") + " /* the end */ // of it";
                fs.writeFileSync(path.join(dir, ".tripwirerc.json"), text, "utf8");

                const found = new DefaultConfigLoader().load(dir).filter((entry) => entry.filePath.indexOf(dir) === 0);
                assert.deepEqual(found[0].config, config as any);
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });

        it("should say what is wrong with a .json file that is not JSON, at its own place in the file", () => {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-cfg-place-"));
            try {
                const filePath = path.join(dir, "tripwire.config.json");
                fs.writeFileSync(filePath, "module.exports = {};\n", "utf8");
                assert.throws(() => {
                    new DefaultConfigLoader().load(dir);
                }, "Failed to parse tripwire config file '" + filePath + "'");

                const text = "{\n  /* a comment\n     of two lines */ \"timeout\": 42 oops\n}\n";
                fs.writeFileSync(filePath, text, "utf8");
                let message = "";
                try {
                    new DefaultConfigLoader().load(dir);
                } catch (e: any) {
                    message = e.message;
                }

                assert.includes(message, "Failed to parse tripwire config file '" + filePath + "'");
                const position = /position (\d+)/.exec(message);
                if (position) {
                    assert.equal(text.substring(Number(position[1]), Number(position[1]) + 4), "oops", message);
                }
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });

        it("should throw a message naming the file when a config cannot be parsed", () => {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-cfg-bad-"));
            try {
                const filePath = path.join(dir, ".tripwirerc");
                fs.writeFileSync(filePath, "{ this is not json ", "utf8");

                assert.throws(() => {
                    new DefaultConfigLoader().load(dir);
                }, filePath);
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });

        it("should load a config written as JavaScript, in a .js file or in an rc file", () => {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-cfg-js-"));
            try {
                fs.mkdirSync(path.join(dir, "inner"));
                fs.writeFileSync(path.join(dir, "tripwire.config.js"), "module.exports = { timeout: 7 };\n", "utf8");
                fs.writeFileSync(path.join(dir, "inner", ".tripwirerc"), "module.exports = { default: { slow: 9 } };\n", "utf8");

                const found = new DefaultConfigLoader().load(path.join(dir, "inner")).filter((entry) => entry.filePath.indexOf(dir) === 0);

                assert.deepEqual(found.map((entry) => entry.config), [ { timeout: 7 }, { slow: 9 } ]);
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });

        it("should throw a message naming the file when a JavaScript config fails to load", () => {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-cfg-jsbad-"));
            try {
                const filePath = path.join(dir, "tripwire.config.js");
                fs.writeFileSync(filePath, "throw new Error(\"bad config\");\n", "utf8");

                assert.throws(() => {
                    new DefaultConfigLoader().load(dir);
                }, "Failed to load tripwire config file '" + filePath + "': bad config");
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });

        describe("home directory", () => {
            const realOs = createRequire(__filename)("os");
            const orgHomedir = realOs.homedir;
            let home = "";

            selfBeforeAll(() => {
                home = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-cfg-home-"));
            });

            selfAfterAll(() => {
                realOs.homedir = orgHomedir;
                fs.rmSync(home, { recursive: true, force: true });
            });

            it("should read the first config in the user's home, ahead of the project's", () => {
                fs.mkdirSync(path.join(home, ".config", "tripwire"), { recursive: true });
                fs.writeFileSync(path.join(home, ".config", "tripwire", "tripwire.config.json"), JSON.stringify({ timeout: 11 }), "utf8");
                realOs.homedir = () => home;
                try {
                    const found = new DefaultConfigLoader().load(root);

                    assert.equal(found[0].filePath, path.join(home, ".config", "tripwire", "tripwire.config.json"));
                    assert.deepEqual(found[0].config, { timeout: 11 });
                } finally {
                    realOs.homedir = orgHomedir;
                }
            });

            it("should look in no home when there is none", () => {
                realOs.homedir = () => "";
                try {
                    const found = new DefaultConfigLoader().load(root);

                    assert.isTrue(found.every((entry) => entry.filePath.indexOf(home) !== 0));
                } finally {
                    realOs.homedir = orgHomedir;
                }
            });
        });

        it("should prefer the higher-priority file name when several sit in one directory", () => {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-cfg-names-"));
            try {
                fs.writeFileSync(path.join(dir, ".tripwirerc"), JSON.stringify({ timeout: 1 }), "utf8");
                fs.writeFileSync(path.join(dir, "tripwire.config.json"), JSON.stringify({ timeout: 2 }), "utf8");

                const found = new DefaultConfigLoader().load(dir).filter((entry) => entry.filePath.indexOf(dir) === 0);

                assert.equal(found.length, 1, "one directory contributes at most one config");
                assert.equal(path.basename(found[0].filePath), "tripwire.config.json", "the later name in the search order wins");
                assert.equal((found[0].config as any).timeout, 2);
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });
    });
});
