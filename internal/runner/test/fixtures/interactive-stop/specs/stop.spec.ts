/*
 * Fixture for the Stop steps of internal/runner/test/src/ux/interactivePage.test.ts -- not part of
 * the runner's own suite (it lives outside test/src). The first test waits until the page test
 * releases it, so Stop is chosen while a test is running; the two after it never start.
 */
import { describe, it, assert, ITestContext } from "@nevware21/tripwire";

describe("Stop", () => {
    it("waits to be released", function(this: ITestContext, done: () => void) {
        this.timeout(60000);
        const host: any = self;
        host.__tripwireWaiting = true;

        function _poll() {
            if (host.__tripwireRelease) {
                assert.isTrue(true);
                done();
                return;
            }

            setTimeout(_poll, 10);
        }

        _poll();
    });

    it("runs after the release", () => {
        assert.equal(1 + 1, 2);
    });

    it("runs last", () => {
        assert.equal("a" + "b", "ab");
    });
});
