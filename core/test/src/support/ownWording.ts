/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { assert } from "../../../src/assert/assertClass";

/**
 * The wording of an assertion failure's message, without the description of its props (` ::: running ...`)
 * that follows it, which is checked to be there.
 * @param message - The failure's message, without what caused it.
 */
export function ownWording(message: string): string {
    assert.includes(message, " ::: running ", "the message says what the failed assertion was doing");

    return message.split(" ::: running ")[0];
}
