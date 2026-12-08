import { describe, expect, it } from "vitest";
import { ciVerdict, type CheckRun } from "./ci-verdict.ts";

const success: CheckRun = {
    name: "CI Passed",
    status: "completed",
    conclusion: "success",
    completedAt: "2026-01-01T00:00:00Z",
};

describe("ciVerdict", () => {
    it("passes when every required check succeeded", () => {
        expect(ciVerdict([success], [{ name: "CI Passed" }])).toBe("passed");
    });

    it("fails on a failed conclusion", () => {
        expect(ciVerdict([{ ...success, conclusion: "failure" }], [{ name: "CI Passed" }])).toBe(
            "failed",
        );
    });

    it("stays pending while a run is not complete", () => {
        expect(
            ciVerdict(
                [{ ...success, status: "in_progress", conclusion: null }],
                [{ name: "CI Passed" }],
            ),
        ).toBe("pending");
    });

    it("waits for a newer run instead of accepting an older success", () => {
        expect(
            ciVerdict(
                [
                    success,
                    {
                        name: "CI Passed",
                        status: "in_progress",
                        conclusion: null,
                        completedAt: "2026-01-01T01:00:00Z",
                    },
                ],
                [{ name: "CI Passed" }],
            ),
        ).toBe("pending");
    });

    it("fails on the latest completed re-run", () => {
        expect(
            ciVerdict(
                [
                    success,
                    {
                        name: "CI Passed",
                        status: "completed",
                        conclusion: "failure",
                        completedAt: "2026-01-01T01:00:00Z",
                    },
                ],
                [{ name: "CI Passed" }],
            ),
        ).toBe("failed");
    });

    it("treats an absent check as pending", () => {
        expect(ciVerdict([], [{ name: "CI Passed" }])).toBe("pending");
    });

    it("only allows skipped/neutral when the requirement opts in", () => {
        expect(ciVerdict([{ ...success, conclusion: "skipped" }], [{ name: "CI Passed" }])).toBe(
            "failed",
        );
        expect(
            ciVerdict(
                [{ ...success, conclusion: "skipped" }],
                [{ name: "CI Passed", allowSkipped: true }],
            ),
        ).toBe("passed");
    });
});
