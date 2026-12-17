import type { CheckRun } from "@hatsu-js/core";
import type { PullRequest } from "@hatsu-js/plugin-api";
import { configSchema, type ReleaseConfig } from "@hatsu-js/schema";
import { describe, expect, it, vi } from "vitest";
import { reconcileTags, type TagReconcileDeps } from "./forge-commands.ts";

function makeConfig(
    options: {
        timeoutSeconds?: number;
        intervalSeconds?: number;
    } = {},
): ReleaseConfig {
    return configSchema.parse({
        repository: { forge: "github", owner: "acme", name: "widget" },
        engine: { adapter: "git-cliff" },
        channels: [
            {
                name: "stable",
                rank: 1,
                preRelease: null,
                supports: ["major", "minor", "patch"],
                targets: { npm: { tag: "latest" } },
            },
        ],
        versioning: {
            groups: {
                core: {
                    role: "driver",
                    tag: "v{{version}}",
                    versionSource: "package.json",
                    files: [{ path: "package.json", kind: "manifest" }],
                },
            },
        },
        tagging: {
            requiredChecks: [{ name: "CI Passed" }],
            wait: {
                mode: "poll",
                timeoutSeconds: options.timeoutSeconds ?? 60,
                intervalSeconds: options.intervalSeconds ?? 30,
            },
        },
        ci: {
            adapter: "github-actions",
            workflows: {
                releasePr: ".github/workflows/release-pr.yaml",
                sync: ".github/workflows/release-pr-sync.yaml",
                tag: ".github/workflows/release-tag.yaml",
                publish: ".github/workflows/release.yaml",
            },
        },
    });
}

const mergedReleasePr: PullRequest = {
    id: "42",
    number: 42,
    title: "chore(release): v1.2.3",
    branch: "release/1.2.3",
    base: "main",
    baseSha: "base111",
    headSha: "head222",
    mergeSha: "merge333",
    state: "merged",
};

const pendingCheck: CheckRun = { name: "CI Passed", status: "in_progress", conclusion: null };
const failedCheck: CheckRun = { name: "CI Passed", status: "completed", conclusion: "failure" };
const passedCheck: CheckRun = { name: "CI Passed", status: "completed", conclusion: "success" };

function makeDeps(
    overrides: {
        config?: ReleaseConfig;
        pulls?: PullRequest[];
        tags?: string[];
        checksResponses?: CheckRun[][];
        dryRun?: boolean;
        wait?: boolean;
    } = {},
) {
    const logs: string[] = [];
    const errors: string[] = [];
    const checksQueue = [...(overrides.checksResponses ?? [[passedCheck]])];
    let currentTime = 0;

    const createTag = vi.fn<TagReconcileDeps["forge"]["createTag"]>(async () => "created");
    const dispatch = vi.fn<TagReconcileDeps["forge"]["dispatch"]>(async () => {});
    const checks = vi.fn<TagReconcileDeps["forge"]["checks"]>(async () => {
        if (checksQueue.length > 1) return checksQueue.shift()!;
        return checksQueue[0] ?? [];
    });

    const deps: TagReconcileDeps = {
        config: overrides.config ?? makeConfig(),
        forge: {
            pullRequests: async () => overrides.pulls ?? [mergedReleasePr],
            checks,
            createTag,
            dispatch,
        },
        git: {
            tags: async () => overrides.tags ?? [],
        },
        dryRun: overrides.dryRun ?? false,
        wait: overrides.wait ?? false,
        now: () => currentTime,
        sleep: async (ms) => {
            currentTime += ms;
        },
        log: (message) => logs.push(message),
        error: (message) => errors.push(message),
    };

    return { deps, logs, errors, createTag, dispatch, checks };
}

describe("reconcileTags", () => {
    it("fails when required checks fail while waiting", async () => {
        const { deps, errors, createTag, dispatch } = makeDeps({
            wait: true,
            checksResponses: [[pendingCheck], [failedCheck]],
        });

        const ok = await reconcileTags(deps);

        expect(ok).toBe(false);
        expect(errors).toEqual(["release/1.2.3: required checks failed on merge333"]);
        expect(createTag).not.toHaveBeenCalled();
        expect(dispatch).not.toHaveBeenCalled();
    });

    it("fails when required checks fail without --wait", async () => {
        const { deps, errors, createTag, dispatch } = makeDeps({
            wait: false,
            checksResponses: [[failedCheck]],
        });

        const ok = await reconcileTags(deps);

        expect(ok).toBe(false);
        expect(errors).toEqual(["release/1.2.3: required checks failed on merge333"]);
        expect(createTag).not.toHaveBeenCalled();
        expect(dispatch).not.toHaveBeenCalled();
    });

    it("fails when required checks time out while waiting", async () => {
        const { deps, errors, createTag, dispatch } = makeDeps({
            wait: true,
            checksResponses: [[pendingCheck]],
        });

        const ok = await reconcileTags(deps);

        expect(ok).toBe(false);
        expect(errors).toEqual([
            "release/1.2.3: required checks did not pass before timeout on merge333",
        ]);
        expect(createTag).not.toHaveBeenCalled();
        expect(dispatch).not.toHaveBeenCalled();
    });

    it("succeeds and creates the tag when pending checks pass while waiting", async () => {
        const { deps, logs, errors, createTag, dispatch } = makeDeps({
            wait: true,
            checksResponses: [[pendingCheck], [passedCheck]],
        });

        const ok = await reconcileTags(deps);

        expect(ok).toBe(true);
        expect(errors).toEqual([]);
        expect(logs).toEqual(["v1.2.3: created"]);
        expect(createTag).toHaveBeenCalledWith("v1.2.3", "merge333", { dryRun: false });
        expect(dispatch).toHaveBeenCalledWith(
            "release.yaml",
            "v1.2.3",
            { tag: "v1.2.3", version: "1.2.3", line: "core" },
            { dryRun: false },
        );
    });

    it("logs pending checks without failing when not waiting", async () => {
        const { deps, logs, errors, createTag } = makeDeps({
            wait: false,
            checksResponses: [[pendingCheck]],
        });

        const ok = await reconcileTags(deps);

        expect(ok).toBe(true);
        expect(errors).toEqual([]);
        expect(logs).toEqual(["release/1.2.3: checks are pending"]);
        expect(createTag).not.toHaveBeenCalled();
    });

    it("reports non-passing checks on stdout without failing in dry-run mode", async () => {
        const pendingRun = makeDeps({
            dryRun: true,
            wait: false,
            checksResponses: [[pendingCheck]],
        });
        expect(await reconcileTags(pendingRun.deps)).toBe(true);
        expect(pendingRun.logs).toEqual(["release/1.2.3: checks are pending"]);
        expect(pendingRun.errors).toEqual([]);

        const failedRun = makeDeps({
            dryRun: true,
            wait: true,
            checksResponses: [[failedCheck]],
        });
        expect(await reconcileTags(failedRun.deps)).toBe(true);
        expect(failedRun.logs).toEqual(["release/1.2.3: checks are failed"]);
        expect(failedRun.errors).toEqual([]);
    });

    it("still tags passing PRs when another untagged PR has failed checks", async () => {
        const passingPr: PullRequest = {
            ...mergedReleasePr,
            id: "43",
            branch: "release/1.2.4",
            mergeSha: "merge444",
        };
        const { deps, logs, errors, createTag } = makeDeps({
            wait: false,
            pulls: [mergedReleasePr, passingPr],
            checksResponses: [[failedCheck], [passedCheck]],
        });

        const ok = await reconcileTags(deps);

        expect(ok).toBe(false);
        expect(errors).toEqual(["release/1.2.3: required checks failed on merge333"]);
        expect(logs).toEqual(["v1.2.4: created"]);
        expect(createTag).toHaveBeenCalledWith("v1.2.4", "merge444", { dryRun: false });
    });

    it("creates follower tags alongside the driver tag and dispatches publish only for the driver", async () => {
        const configWithFollower = configSchema.parse({
            ...makeConfig(),
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        tag: "v{{version}}",
                        versionSource: "package.json",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                    "@acme/sdk": {
                        role: "follower",
                        follows: "core",
                        tag: "{{groupBaseName}}-v{{version}}",
                        files: [{ path: "packages/sdk/package.json", kind: "manifest" }],
                    },
                    "@acme/untagged": {
                        role: "follower",
                        follows: "core",
                        files: [{ path: "packages/untagged/package.json", kind: "manifest" }],
                    },
                },
            },
        });

        const { deps, logs, errors, createTag, dispatch } = makeDeps({
            config: configWithFollower,
            checksResponses: [[passedCheck]],
        });

        const ok = await reconcileTags(deps);

        expect(ok).toBe(true);
        expect(errors).toEqual([]);
        expect(logs).toEqual(["sdk-v1.2.3: created", "v1.2.3: created"]);
        expect(createTag).toHaveBeenCalledTimes(2);
        expect(createTag).toHaveBeenNthCalledWith(1, "sdk-v1.2.3", "merge333", { dryRun: false });
        expect(createTag).toHaveBeenNthCalledWith(2, "v1.2.3", "merge333", { dryRun: false });
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(dispatch).toHaveBeenCalledWith(
            "release.yaml",
            "v1.2.3",
            { tag: "v1.2.3", version: "1.2.3", line: "core" },
            { dryRun: false },
        );
    });

    it("verifies existing driver and follower tag targets when backfilling missing followers without re-dispatching publish", async () => {
        const configWithFollower = configSchema.parse({
            ...makeConfig(),
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        tag: "v{{version}}",
                        versionSource: "package.json",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                    "@acme/sdk": {
                        role: "follower",
                        follows: "core",
                        tag: "{{groupBaseName}}-v{{version}}",
                        files: [{ path: "packages/sdk/package.json", kind: "manifest" }],
                    },
                },
            },
        });

        const { deps, logs, errors, createTag, dispatch } = makeDeps({
            config: configWithFollower,
            tags: ["v1.2.3"],
            checksResponses: [[passedCheck]],
        });

        const ok = await reconcileTags(deps);

        expect(ok).toBe(true);
        expect(errors).toEqual([]);
        expect(logs).toEqual(["sdk-v1.2.3: created"]);
        expect(createTag).toHaveBeenCalledTimes(2);
        expect(createTag).toHaveBeenNthCalledWith(1, "v1.2.3", "merge333", { dryRun: false });
        expect(createTag).toHaveBeenNthCalledWith(2, "sdk-v1.2.3", "merge333", { dryRun: false });
        expect(dispatch).not.toHaveBeenCalled();

        const alreadyComplete = makeDeps({
            config: configWithFollower,
            tags: ["v1.2.3", "sdk-v1.2.3"],
            checksResponses: [[passedCheck]],
        });
        expect(await reconcileTags(alreadyComplete.deps)).toBe(true);
        expect(alreadyComplete.logs).toEqual([]);
        expect(alreadyComplete.createTag).not.toHaveBeenCalled();
    });

    it("skips duplicate older merged release PRs after creating the tag in the same run", async () => {
        const newerPr: PullRequest = {
            ...mergedReleasePr,
            id: "9",
            number: 9,
            mergeSha: "merge999",
        };
        const revertedPr: PullRequest = {
            ...mergedReleasePr,
            id: "7",
            number: 7,
            mergeSha: "merge777",
        };

        const { deps, logs, errors, createTag, dispatch } = makeDeps({
            pulls: [newerPr, revertedPr],
            tags: [],
            checksResponses: [[passedCheck]],
        });

        const ok = await reconcileTags(deps);

        expect(ok).toBe(true);
        expect(errors).toEqual([]);
        expect(logs).toEqual(["v1.2.3: created"]);
        expect(createTag).toHaveBeenCalledTimes(1);
        expect(createTag).toHaveBeenCalledWith("v1.2.3", "merge999", { dryRun: false });
        expect(dispatch).toHaveBeenCalledTimes(1);
    });
});
