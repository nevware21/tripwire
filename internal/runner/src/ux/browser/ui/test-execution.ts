/*
 * @nevware21/tripwire
 * https://github.com/nevware21/tripwire
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { testState, findSuiteNode, setCurrentExecutingTestKey, setLastObservedTestKey, assertionDomQueue, runCounts } from "./state";
import { arrSome, objForEachKey } from "@nevware21/ts-utils";
import { ensureTestNode, ensureSuiteNode, setTestStatus, updateSuiteStatus, appendSyntheticAssertion, updateRunSummary, endAllSuites, flushAssertionDomQueue } from "./ui-rendering";
import { getSuiteKeyChain, makeSuiteKey } from "../../../shared/suiteNames";
import { assertCountEl } from "./dom";
import { SuiteNode, TestNode } from "./shared";

export function findActiveTestKey() {
    var keys = Object.keys(testState);
    for (var idx = keys.length - 1; idx >= 0; idx--) {
        var key = keys[idx];
        if (testState[key] && testState[key].status === "running") {
            return key;
        }
    }

    return "";
}

/** Ends `suiteNode` -- its tests are all done -- unless it has already ended. */
function _endSuite(suiteNode: SuiteNode | undefined) {
    if (suiteNode && !suiteNode.ended) {
        suiteNode.ended = true;
        updateSuiteStatus(suiteNode.key);
    }
}

export function _handleSuiteStart(suiteParts: any) {
    // No suiteStart or suiteDone is sent for the tests outside any describe, which run before the first
    // suite does: one starting ends their "(default suite)"
    _endSuite(findSuiteNode(makeSuiteKey([])));

    var suiteNode = ensureSuiteNode(suiteParts || []);

    // A describe of the same name in a later file runs its tests in this node too: it is open again
    // until that one's suiteDone
    if (suiteNode.ended) {
        suiteNode.ended = false;
        updateSuiteStatus(suiteNode.key);
    }
}

export function _handleSuiteDone(suiteParts: any, durationMs: any) {
    var suiteNode = ensureSuiteNode(suiteParts || []);
    suiteNode.durationMs = durationMs || 0;
    suiteNode.ended = true;
    updateSuiteStatus(suiteNode.key);
}

export function _handleTestStart(suiteParts: any, testName: any, updateFilter: (node: TestNode) => void) {
    var node = ensureTestNode(suiteParts || [], testName || "(unnamed test)");
    setCurrentExecutingTestKey(node.key);
    setLastObservedTestKey(node.key);
    setTestStatus(node, "running", updateFilter);

    // A test of a suite that has ended -- the "(default suite)", which a suite starting ends -- opens it again
    var suiteNode = findSuiteNode(node.suiteKey);
    if (suiteNode && suiteNode.ended) {
        suiteNode.ended = false;
        updateSuiteStatus(suiteNode.key);
    }

    return node;
}

function _hasQueuedAssertion(testKey: string): boolean {
    return arrSome(assertionDomQueue, function(entry) {
        return !!entry && entry.testKey === testKey;
    });
}

export function _handleTestDone(suiteParts: any, testName: any, endStatus: any, durationMs: any, endErrorText: any, updateFilter: (node: TestNode) => void) {
    var node = ensureTestNode(suiteParts || [], testName || "(unnamed test)");
    var statusText = endStatus ? String(endStatus) : "pending";
    // A skipped or pending test is shown as skipped: drawing it as passed claimed it had run
    var status = statusText === "passed" ? "passed" : ((statusText === "skipped" || statusText === "pending") ? "skipped" : "failed");
    var suiteNode = findSuiteNode(node.suiteKey);

    setLastObservedTestKey(node.key);
    node.durationMs = durationMs || 0;
    setTestStatus(node, status, updateFilter);

    // Only a test that reported no assertion at all gets a synthetic one explaining the failure.
    // Assertions render on the next animation frame, so the one that failed this test is usually
    // still in the queue here -- counting only the rendered ones drew every failure twice: the
    // real assertion and a "Test failed" row beneath it.
    if (status === "failed" && node.assertionCount === 0 && !_hasQueuedAssertion(node.key)) {
        var errText = endErrorText ? String(endErrorText) : "";
        var label = /timeout/i.test(errText) ? "Test timed out" : "Test failed";
        appendSyntheticAssertion(node, false, label, errText, assertCountEl);
    }

    if (!node.doneCounted && suiteNode) {
        node.doneCounted = true;
        runCounts[status as "passed" | "failed" | "skipped"]++;

        var suiteChain = getSuiteKeyChain(node.suiteParts || []);
        for (var sc = 0; sc < suiteChain.length; sc++) {
            var aggSuite = findSuiteNode(suiteChain[sc]);
            if (aggSuite) {
                aggSuite.done++;
                if (status === "failed") {
                    aggSuite.failed++;
                } else if (status === "skipped") {
                    aggSuite.skipped = (aggSuite.skipped || 0) + 1;
                }
                updateSuiteStatus(aggSuite.key);
            }
        }

        updateRunSummary();
    }

    setCurrentExecutingTestKey("");
    return node;
}

/**
 * Ends what the run left unfinished, once it is over: a test it started and never finished -- a run that
 * failed, as a worker does when a test throws from a timer -- is failed with it, with a row saying why,
 * and then every suite no suiteDone ended is ended. None is still drawn as running.
 */
export function _handleRunEnd(updateFilter: (node: TestNode) => void) {
    objForEachKey(testState, function(key, node) {
        if (node && node.status === "running") {
            var reason = "The run ended before this test did";

            // _handleTestDone gives the row saying why only to a test that made no assertion: one that made
            // some is given it here, below its own, which are drawn first -- they wait for the next frame
            var madeAssertions = node.assertionCount > 0 || _hasQueuedAssertion(node.key);
            if (madeAssertions) {
                flushAssertionDomQueue(assertCountEl);
            }

            _handleTestDone(node.suiteParts, node.testName, "failed", 0, reason, updateFilter);

            if (madeAssertions) {
                appendSyntheticAssertion(node, false, "Test failed", reason, assertCountEl);
            }
        }
    });

    endAllSuites();
}
