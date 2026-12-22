/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { SuiteFn } from "../../types/SuiteFn";

/**
 * Suite definition function (describe/suite)
 *
 * As in Mocha, the suite holds what `specDefinitions` declares before it returns: a promise it returns is
 * not waited for, so what an `async` callback declares after its first `await` is not the suite's. The
 * tripwire runner, as Mocha does, lets what the loading of the test files left to do run before the tests
 * start, so that goes to the run's root -- a test there runs, and a hook runs for every test. What the
 * callback declares after waiting on a timer, or on I/O, goes there only if that wait ends before the
 * runner has finished loading the test files: after a longer wait, it goes to a suite the run never
 * runs, with no error. Mocha has no such cutoff: there, a late `it` is missed once the root's tests
 * have started, but a late `describe` can still run if the run has not yet finished the root's suites.
 * @since 0.2.0
 */
export interface ISuiteDefinitionFn {
    (description: string, specDefinitions: SuiteFn): void;
    only(description: string, specDefinitions: SuiteFn): void;
    skip(description: string, specDefinitions: SuiteFn): void;
}
