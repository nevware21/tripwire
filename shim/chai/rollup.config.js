import nodeResolve from "@rollup/plugin-node-resolve";
import commonjs from "@rollup/plugin-commonjs";
import cleanup from 'rollup-plugin-cleanup';

const UglifyJs = require('uglify-js');

const version = require("./package.json").version;
const outputName = "tripwire-chai";
const banner = [
    "/*!",
    ` * NevWare21 Solutions LLC - tripwire-chai, ${version}`,
    " * https://github.com/nevware21/tripwire",
    " * Copyright (c) NevWare21 Solutions LLC and contributors. All rights reserved.",
    " * Licensed under the MIT license.",
    " */"
].join("\n");

function isSourceMapEnabled(options) {
    if (options) {
        return options.sourceMap !== false && options.sourcemap !== false;
    }

    return false;
}

function _doMinify(code, filename, options, chunkOptions) {
    var theCode = {};
    theCode[filename] = code;

    let theOptions = Object.assign({}, options);
    if (theOptions.hasOwnProperty("sourcemap")) {
        delete theOptions.sourcemap;
    }

    if (isSourceMapEnabled(options)) {
        theOptions.sourceMap = {
            filename: filename
        };
        if (filename) {
            theOptions.sourceMap.url = filename + ".map";
        }
    }

    var result = UglifyJs.minify(theCode, theOptions);

    if (result.error) {
        throw new Error(JSON.stringify(result.error));
    }

    var transform = {
        code: result.code
    };

    if (isSourceMapEnabled(options) && result.map) {
        transform.map = result.map;
    }

    return transform;
}

export function uglify3(options = {}) {

    return {
        name: "internal-rollup-uglify-js",
        renderChunk(code, chunk, chkOpt) {
            return _doMinify(code, chunk.filename, options, chkOpt);
        }
    }
}

// Which builds are ES5, the resolver that keeps each dependency's ES5 build in them, and the check
// that fails a build holding anything newer (see tools/rollupEs5.js, which core and shim/chai share)
const { isEs5, preferMainFields, failOnNonEs5 } = require("../../tools/rollupEs5.js")(require("typescript"));

const rollupConfigFactory = (srcPath, destPath, isMinified, path, format = "iife", postfix = "") => {
    const mainFields = [ "module", "main" ];

    const taskRollupConfig = {
        input: `./${srcPath}/index.js`,
        output: {
            file: `./${destPath}/${path}/${outputName}${postfix}.js`,
            banner: banner,
            format: format,
            name: "nevware21.tripwire.chai",
            freeze: false,
            sourcemap: true,
            globals: {
                "@nevware21/tripwire": "nevware21.tripwire"
            }
        },
        // Core is a runtime dependency, packaged in its own bundle: loaded beside this one, never a copy in it
        external: [ "fs", "path", "@nevware21/tripwire" ],
        plugins: [
            nodeResolve({
                module: true,
                browser: false,
                preferBuiltins: true,
                mainFields: mainFields
            }),
            commonjs(),
            cleanup({
                comments: [
                    /[#@]__/,
                    /^!/
                ]
            })
        ]
    };

    if (isMinified) {
        taskRollupConfig.output.file = `./${destPath}/${path}/${outputName}${postfix}.min.js`;
        taskRollupConfig.plugins.push(
            uglify3({
                ie8: false,
                // Not an ES module: an iife or umd bundle is a classic script. uglify-js defaults
                // `module` on, which compresses as though the code were an ES2015+ module --
                // dropping its "use strict" as redundant, writing its functions as arrows an ES5
                // engine cannot run, and, with the top level its own, declaring its helpers as
                // globals of the page (`e`, `t`) that a test's own names then replace.
                module: false,
                // Not `unsafe`: among other things it writes String(x) as ""+x, which throws for a
                // Symbol -- and an assertion turns the test's own values into text
                compress: {
                    passes:3
                },
                output: {
                    preamble: banner,
                    webkit:true
                }
            })
        );
    }

    // The ES5 builds: each package by its ES5 build, and nothing in the result an ES5 engine cannot parse
    if (isEs5(srcPath)) {
        taskRollupConfig.plugins.unshift(preferMainFields(mainFields));
        taskRollupConfig.plugins.push(failOnNonEs5());
    }

    return taskRollupConfig;
};

const rollupConfigMainEntry = (srcPath, destPath, path, format = "umd") => {
    const taskRollupConfig = {
        input: `./${srcPath}/index.js`,
        output: {
            file: `./${destPath}/${path}/${outputName}.js`,
            banner: banner,
            format: format,
            name: "nevware21.tripwire.chai",
            freeze: false,
            sourcemap: true,
            globals: {
                "@nevware21/tripwire": "nevware21.tripwire",
                "@nevware21/ts-utils": "nevware21.ts-utils",
                "@nevware21/ts-async": "nevware21.ts-async"
            }
        },
        // The packages it depends on, as core's own main entry leaves its dependencies: loaded beside it
        external: [ "fs", "path", "@nevware21/tripwire", "@nevware21/ts-utils", "@nevware21/ts-async" ],
        plugins: [
            cleanup({
                comments: [
                    /[#@]__/,
                    /^!/,
                    "some",
                    "ts"
                ]
            })
        ]
    };

    // Nothing in an ES5 build an ES5 engine cannot parse
    if (isEs5(srcPath)) {
        taskRollupConfig.plugins.push(failOnNonEs5());
    }

    return taskRollupConfig;
};

// A circular import between this repository's own modules fails the build: which module's exports
// exist when another reads them then depends on which file happens to load first. A cycle entirely
// inside a third-party package is left as a warning, since it is not ours to fix.
function failOnCircularImport(warning, warn) {
    if (warning.code === "CIRCULAR_DEPENDENCY") {
        const ids = warning.ids || [];
        if (!ids.some((id) => /[\\/]node_modules[\\/]/.test(id))) {
            throw new Error("Circular import: " + (ids.length ? ids.join(" -> ") : warning.message));
        }
    }

    warn(warning);
}

export default [
    rollupConfigMainEntry("build/es5/mod", "dist/es5", "main", "umd"),
    rollupConfigMainEntry("build/es6/mod", "dist/es6", "main", "umd"),
    rollupConfigMainEntry("build/es5/mod", "dist/es5", "mod", "es"),
    rollupConfigMainEntry("build/es6/mod", "dist/es6", "mod", "es"),

    // The ES5 umd bundle in dist, with core loaded beside it (Used for testing -- will be removed in a future release)
    rollupConfigFactory("build/es5/mod", "dist/es5", false, "umd", "umd"),

    // ES5 Bundles
    rollupConfigFactory("build/es5/mod", "bundle/es5", false, "iife", "iife"),
    rollupConfigFactory("build/es5/mod", "bundle/es5", true, "iife", "iife"),
    rollupConfigFactory("build/es5/mod", "bundle/es5", false, "umd", "umd"),
    rollupConfigFactory("build/es5/mod", "bundle/es5", true, "umd", "umd"),

    // ES6 Bundles
    rollupConfigFactory("build/es6/mod", "bundle/es6", false, "iife", "iife"),
    rollupConfigFactory("build/es6/mod", "bundle/es6", true, "iife", "iife"),
    rollupConfigFactory("build/es6/mod", "bundle/es6", false, "umd", "umd"),
    rollupConfigFactory("build/es6/mod", "bundle/es6", true, "umd", "umd")
].map((config) => Object.assign(config, { onwarn: failOnCircularImport }));
