import { describe, expect, it } from "vitest";
import { syncPlan } from "./sync-plan.ts";

const currentBaseSha = "newbase";

describe("syncPlan", () => {
    it("dispatches a release PR when none is open", () => {
        const actions = syncPlan({ pulls: [], markers: [], tags: [], currentBaseSha });

        expect(actions).toEqual([{ action: "dispatch", reason: "no open release PR" }]);
    });

    it("closes, deletes, and redispatches a stale release PR", () => {
        const actions = syncPlan({
            pulls: [{ id: "pr1", branch: "release/1.2.3", version: "1.2.3", baseSha: "oldbase" }],
            markers: [],
            tags: [],
            currentBaseSha,
        });

        expect(actions.map((action) => action.action)).toEqual(["close", "delete", "redispatch"]);
        expect(actions[2]?.markerName).toBe("sync-retry/1.2.3");
    });

    it("skips a PR already based on the current base", () => {
        const actions = syncPlan({
            pulls: [
                { id: "pr1", branch: "release/1.2.3", version: "1.2.3", baseSha: currentBaseSha },
            ],
            markers: [],
            tags: [],
            currentBaseSha,
        });

        expect(actions).toEqual([
            {
                action: "skip",
                pullId: "pr1",
                reason: "release PR is already based on the current base",
            },
        ]);
    });

    it("drops a marker when the version is already tagged", () => {
        const actions = syncPlan({
            pulls: [{ id: "pr1", branch: "release/1.2.3", version: "1.2.3", baseSha: "oldbase" }],
            markers: [{ name: "sync-retry/1.2.3", version: "1.2.3" }],
            tags: ["1.2.3"],
            currentBaseSha,
        });

        expect(actions.map((action) => action.action)).toEqual(["skip", "drop-marker"]);
    });

    it("resumes an interrupted sync from a marker", () => {
        const actions = syncPlan({
            pulls: [],
            markers: [{ name: "sync-retry/1.2.3", version: "1.2.3" }],
            tags: [],
            currentBaseSha,
        });

        expect(actions).toEqual([
            {
                action: "redispatch",
                markerName: "sync-retry/1.2.3",
                reason: "resume an interrupted PR sync",
            },
        ]);
    });

    it("drops an orphan marker for a tagged version", () => {
        const actions = syncPlan({
            pulls: [],
            markers: [{ name: "sync-retry/1.2.3", version: "1.2.3" }],
            tags: ["1.2.3"],
            currentBaseSha,
        });

        expect(actions[0]?.action).toBe("drop-marker");
    });
});
