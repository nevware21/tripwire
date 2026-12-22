/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

/**
 * Describes an error that nothing caught -- one a timer or an event handler threw, say -- while no test and
 * no hook was running to fail with it, as {@link ITestRunner.uncaughtError} was told of it. One thrown while
 * a test or hook is running fails that test or hook instead, and is not listed.
 *
 * Deliberately plain and fully serializable, as {@link IHookFailure} is: the browser and worker targets
 * return their summary to the CLI across a `postMessage` boundary.
 * @since 0.2.0
 */
export interface IUncaughtError {
    /**
     * The error's message.
     */
    message: string;

    /**
     * The error's stack, when the thrown value carried one.
     */
    stack?: string;

    /**
     * The test or hook that had run last, with its suites: the likeliest to have left whatever threw it.
     * Absent when the error came before the first test or hook, as the test files loaded.
     */
    after?: string;
}
