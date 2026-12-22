/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { assert } from "@nevware21/tripwire";
import { _findInlineMap, _withInlineMap, _withoutMapComment } from "../../../src/execute/inlineMap";

const MAP = { version: 3, sources: [ "a.ts" ], names: [] as string[], mappings: "AAAA" };
const COMMENT = "//# sourceMappingURL=";

/**
 * The source map a compiled text carries in its own last line.
 */
describe("execute inline map", () => {
    it("reads the map that ends a text, and gives where it starts", () => {
        const text = _withInlineMap("var a = 1;", MAP);
        const found = _findInlineMap(text);

        assert.deepEqual(found.map, MAP);
        assert.equal(text.substring(0, found.index), "var a = 1;");
        assert.deepEqual(_findInlineMap(text + "\r\n").map, MAP, "a line break may follow it");
        assert.deepEqual(_findInlineMap(text.replace("json;base64", "json;charset=utf-8;base64")).map, MAP);
    });

    it("finds none in a text that has none, one of a file's, or one that cannot be read", () => {
        assert.isNull(_findInlineMap("var a = 1;"));
        assert.isNull(_findInlineMap("var a = 1;\n" + COMMENT + "a.js.map"));
        assert.isNull(_findInlineMap("var a = 1;\n" + COMMENT + "data:application/json;base64," + Buffer.from("{ not json").toString("base64")));
    });

    it("takes no notice of one that is only in a string of the code", () => {
        const code = "var text = \"" + COMMENT + "data:application/json;base64," + Buffer.from(JSON.stringify(MAP)).toString("base64") + "\";";

        assert.isNull(_findInlineMap(code));
        assert.equal(_withoutMapComment(code), code);
        assert.equal(_withoutMapComment("var text = '" + COMMENT + "a.js.map'"), "var text = '" + COMMENT + "a.js.map'");
    });

    it("puts a map in place of whichever the text had", () => {
        const other = { version: 3, sources: [ "b.ts" ], names: [] as string[], mappings: "" };

        [ "var a = 1;", _withInlineMap("var a = 1;", MAP), "var a = 1;\r\n" + COMMENT + "a.js.map\r\n" ].forEach((text) => {
            const result = _withInlineMap(text, other);

            assert.equal(result.split(COMMENT).length, 2, text);
            assert.deepEqual(_findInlineMap(result).map, other);
            assert.equal(_withoutMapComment(result), "var a = 1;");
        });
    });
});
