/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

/*
 * What the ES5 builds of core and shim/chai (their iife and umd bundles and dist/es5) share: which
 * builds those are, a resolver that takes each dependency's ES5 build, and a check that fails the
 * build on anything in an ES5 output an ES5 engine cannot parse. Both rollup configs load it, and the
 * runner's tests exercise it. TypeScript, whose parser the check uses, is passed in by the caller, so
 * this file resolves no package of its own.
 *
 *   const { isEs5, preferMainFields, failOnNonEs5 } = require("../tools/rollupEs5.js")(require("typescript"));
 */

const nodeFs = require("fs");
const nodePath = require("path");

/** Whether a build is one of the ES5 ones, which must run on an ES5 engine: no ES2015 syntax at all. */
function isEs5(srcPath) {
    return /(^|\/)es5(\/|$)/.test(srcPath);
}

/** The directory of the package named `name` that `file` is in: the nearest above it whose package.json names it. */
function _packageDir(file, name) {
    for (let dir = nodePath.dirname(file); ; dir = nodePath.dirname(dir)) {
        try {
            if (JSON.parse(nodeFs.readFileSync(nodePath.join(dir, "package.json"), "utf8")).name === name) {
                return dir;
            }
        } catch (e) {
            // No package.json here, or not one that reads
        }

        if (nodePath.dirname(dir) === dir) {
            return null;
        }
    }
}

/**
 * Resolves a package an ES5 build imports to the first of mainFields its package.json names that is
 * an ES module build ("module", the ES5 one -- never "main", which may be CommonJS or umd).
 * node-resolve takes a package's "exports" first -- and so the ES6 build its "import" condition
 * names, as @nevware21/chromacon's does -- whatever mainFields asks for. So each import is resolved by
 * node-resolve as ever (its dedupe, a built-in, a require() all as it decides), and only where the
 * file it found is not the package's ES5 module build is that one resolved instead -- through Rollup
 * again, so it carries what node-resolve says of it, the package's sideEffects included. A package
 * with no such build is left as node-resolve found it.
 */
function preferMainFields(mainFields) {
    const moduleFields = mainFields.filter((field) => field !== "main");

    return {
        name: "prefer-main-fields",
        async resolveId(source, importer, options) {
            // A bare package name only: not a path, a file within a package, or a plugin's own id
            if (!importer || !/^(@[^/\\]+\/[^/\\]+|[^./@\\\0][^/\\:]*)$/.test(source)) {
                return null;
            }

            const resolveOptions = Object.assign({}, options, { skipSelf: true });
            const resolved = await this.resolve(source, importer, resolveOptions);
            const fromNodeResolve = options && options.custom && options.custom["node-resolve"];
            if (!resolved || resolved.external || (fromNodeResolve && fromNodeResolve.isRequire)) {
                return resolved;
            }

            const pkgDir = _packageDir(resolved.id, source);
            const pkg = pkgDir ? JSON.parse(nodeFs.readFileSync(nodePath.join(pkgDir, "package.json"), "utf8")) : null;
            for (let lp = 0; pkg && lp < moduleFields.length; lp++) {
                if (typeof pkg[moduleFields[lp]] === "string") {
                    const wanted = nodePath.resolve(pkgDir, pkg[moduleFields[lp]]);

                    return wanted === nodePath.resolve(resolved.id) ? resolved : this.resolve(wanted, importer, resolveOptions);
                }
            }

            return resolved;
        }
    };
}

// A backslash that escapes what follows it: one of an odd number in a row, as `\\\x` is an escaped
// backslash and then `\x`
const _ESCAPE = /(^|[^\\])(\\\\)*\\/.source;

// \u{...}, a code point escape (ES2015), in a string's or a name's source text -- not "\\u{", which is
// an escaped backslash before plain text
const _CODE_POINT_ESCAPE = new RegExp(_ESCAPE + "u\\{");

// What a regular expression's pattern may hold only since ES2018: a named group or lookbehind -- read
// once its escapes and character classes are taken out, where "(?<" is plain text -- and a reference
// to a named group. TypeScript copies a regular expression into ES5 output as it is written.
const _ES2018_GROUP = /\(\?<(?:[=!]|[A-Za-z_$])/;
const _ES2018_REFERENCE = new RegExp(_ESCAPE + "k<");

function _es2018Pattern(pattern) {
    const plain = pattern.replace(/\[(?:\\[\s\S]|[^\]\\])*\]/g, "").replace(/\\[\s\S]/g, "");

    return _ES2018_GROUP.test(plain) || _ES2018_REFERENCE.test(pattern);
}

/**
 * The ES5 helpers, built on the TypeScript compiler `ts` the caller has.
 *
 * @param ts - The typescript module, whose parser the ES5 check uses.
 */
module.exports = function createRollupEs5(ts) {
    /** What in a node an ES5 engine cannot parse, or null: let and const, arrow functions, classes and so on. */
    function es2015Syntax(node, isModule) {
        const K = ts.SyntaxKind;
        // A trailing comma after a function's last parameter or a call's last argument (ES2017)
        if ((node.parameters && node.parameters.hasTrailingComma) || (node.arguments && node.arguments.hasTrailingComma)) {
            return "a trailing comma after the last parameter or argument";
        }

        switch (node.kind) {
            case K.VariableDeclarationList:
                if (node.flags & ts.NodeFlags.Using) {
                    return "a using declaration";
                }

                return (node.flags & ts.NodeFlags.Const) ? "const" : ((node.flags & ts.NodeFlags.Let) ? "let" : null);
            case K.ArrowFunction:
                return "an arrow function";
            case K.ClassDeclaration:
            case K.ClassExpression:
                return "a class";
            case K.TemplateExpression:
            case K.NoSubstitutionTemplateLiteral:
                return "a template string";
            case K.SpreadElement:
            case K.SpreadAssignment:
                return "a spread";
            case K.ComputedPropertyName:
                return "a computed property name";
            case K.ShorthandPropertyAssignment:
                return "a shorthand property";
            case K.MethodDeclaration:
                return "a method shorthand";
            case K.ForOfStatement:
                return "for...of";
            case K.ObjectBindingPattern:
            case K.ArrayBindingPattern:
                return "destructuring";
            case K.YieldExpression:
                return "yield";
            case K.AwaitExpression:
                return "await";
            case K.MetaProperty:
                return "new.target or import.meta";
            case K.BigIntLiteral:
                return "a bigint literal";
            case K.CatchClause:
                return node.variableDeclaration ? null : "a catch with no binding";
            case K.Parameter:
                return node.initializer ? "a default parameter" : (node.dotDotDotToken ? "a rest parameter" : null);
            case K.FunctionDeclaration:
            case K.FunctionExpression:
                return node.asteriskToken ? "a generator" : ((ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Async) ? "an async function" : null);
            case K.BinaryExpression: {
                const op = node.operatorToken.kind;
                if (op === K.EqualsToken && (node.left.kind === K.ArrayLiteralExpression || node.left.kind === K.ObjectLiteralExpression)) {
                    return "a destructuring assignment";
                }

                return [ K.AsteriskAsteriskToken, K.AsteriskAsteriskEqualsToken, K.QuestionQuestionToken, K.QuestionQuestionEqualsToken,
                    K.BarBarEqualsToken, K.AmpersandAmpersandEqualsToken ].indexOf(op) !== -1 ? "the " + ts.tokenToString(op) + " operator" : null;
            }
            case K.CallExpression:
                if (node.expression.kind === K.ImportKeyword) {
                    return "a dynamic import()";
                }

                return node.questionDotToken ? "optional chaining" : null;
            case K.PropertyAccessExpression:
            case K.ElementAccessExpression:
                return node.questionDotToken ? "optional chaining" : null;
            case K.RegularExpressionLiteral: {
                const end = node.text.lastIndexOf("/");
                if (/[dsuvy]/.test(node.text.substring(end + 1))) {
                    return "a regular expression flag ES5 does not have";
                }

                return _es2018Pattern(node.text.substring(1, end)) ? "a named group or lookbehind in a regular expression" : null;
            }
            case K.NumericLiteral: {
                const text = node.getText();
                return /^0[bBoO]/.test(text) ? "a binary or octal literal" : (text.indexOf("_") !== -1 ? "a numeric separator" : null);
            }
            case K.StringLiteral:
            case K.Identifier:
                return _CODE_POINT_ESCAPE.test(node.getText()) ? "a \\u{...} escape" : null;
            case K.ImportDeclaration:
            case K.ExportDeclaration:
            case K.ExportAssignment:
                // An "es" format output is a module, whose imports and exports are all of ES2015 it may hold
                return isModule ? null : "module syntax";
            default:
                return null;
        }
    }

    /**
     * Why `code` is no ES5 an engine can parse -- the first construct newer than ES5, or that it does not
     * parse at all -- with where it is, or null for code that is. Module syntax is allowed where
     * `isModule` is set.
     */
    function findNonEs5(name, code, isModule) {
        const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
        const parseErrors = file.parseDiagnostics;
        if (!Array.isArray(parseErrors)) {
            // Read from TypeScript's internals: should a later TypeScript move them, the check fails
            // loudly rather than passing everything unread
            return "nothing that could be checked: this TypeScript (" + ts.version + ") gives no parseDiagnostics to read";
        }

        if (parseErrors.length) {
            const at = file.getLineAndCharacterOfPosition(parseErrors[0].start || 0);
            return "a parse error at " + (at.line + 1) + ":" + (at.character + 1) + ": " + ts.flattenDiagnosticMessageText(parseErrors[0].messageText, " ");
        }

        let found = null;
        (function visit(node) {
            const what = found ? null : es2015Syntax(node, isModule);
            if (what) {
                const at = file.getLineAndCharacterOfPosition(node.getStart(file));
                found = what + " at " + (at.line + 1) + ":" + (at.character + 1) + ": " + node.getText(file).substring(0, 80);
            } else if (!found) {
                ts.forEachChild(node, visit);
            }
        })(file);

        return found;
    }

    /**
     * Fails the build where an ES5 output holds syntax an ES5 engine cannot parse, wherever it came from --
     * a dependency's ES6 build, or a minifier's rewrite -- naming the first, and where it is.
     */
    function failOnNonEs5() {
        return {
            name: "fail-on-non-es5",
            generateBundle(outputOptions, bundle) {
                Object.keys(bundle).forEach((name) => {
                    const chunk = bundle[name];
                    const found = chunk.type === "chunk" ? findNonEs5(name, chunk.code, outputOptions.format === "es") : null;
                    if (found) {
                        this.error(name + " is an ES5 build, but holds " + found);
                    }
                });
            }
        };
    }

    return { isEs5: isEs5, preferMainFields: preferMainFields, failOnNonEs5: failOnNonEs5, findNonEs5: findNonEs5 };
};
