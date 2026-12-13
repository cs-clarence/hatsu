import type { CommandResult, CommandRunner } from "@hatsu-js/plugin-api";
import { describe, expect, it } from "vitest";
import { GitHubForge } from "./github.ts";

class FakeRunner implements CommandRunner {
    readonly calls: { command: string[]; env?: Record<string, string>; stdin?: string }[] = [];
    private readonly handler: (command: readonly string[]) => CommandResult;

    constructor(handler: (command: readonly string[]) => CommandResult) {
        this.handler = handler;
    }
    async run(
        command: readonly string[],
        options?: { env?: Record<string, string>; stdin?: string },
    ) {
        this.calls.push({ command: [...command], env: options?.env, stdin: options?.stdin });
        return this.handler(command);
    }
}

const ok = (stdout = ""): CommandResult => ({ code: 0, stdout, stderr: "" });
const forge = (handler: (command: readonly string[]) => CommandResult, token?: string) =>
    new GitHubForge({ owner: "acme", repo: "widget", runner: new FakeRunner(handler), token });

describe("GitHubForge", () => {
    it("reuses an open pull request when create fails", async () => {
        const gh = forge((command) => {
            if (command[2] === "create") {
                return { code: 1, stdout: "", stderr: "a pull request already exists" };
            }
            if (command[2] === "view") {
                return ok(
                    JSON.stringify({
                        number: 4,
                        headRefName: "release/1.2.3",
                        baseRefName: "main",
                        title: "chore(release): v1.2.3",
                        state: "OPEN",
                        headRefOid: "head123",
                        baseRefOid: "base123",
                        mergeCommit: null,
                    }),
                );
            }
            return ok();
        });

        const pull = await gh.openPull({
            branch: "release/1.2.3",
            base: "main",
            title: "chore(release): v1.2.3",
            body: "body",
        });

        expect(pull.number).toBe(4);
        expect(pull.state).toBe("open");
    });

    it("passes the PR body through --body-file - over stdin and truncates oversized bodies", async () => {
        const runner = new FakeRunner((command) => {
            if (command[2] === "view") {
                return ok(
                    JSON.stringify({
                        number: 7,
                        headRefName: "release/0.1.0-rc.1",
                        baseRefName: "main",
                        title: "chore(release): v0.1.0-rc.1",
                        state: "OPEN",
                        headRefOid: "head123",
                        baseRefOid: "base123",
                        mergeCommit: null,
                    }),
                );
            }
            return ok();
        });
        const gh = new GitHubForge({ owner: "acme", repo: "widget", runner });
        const hugeBody = Array.from({ length: 2000 }, (_, i) => `- commit line ${i}`).join("\n");

        const pull = await gh.openPull({
            branch: "release/0.1.0-rc.1",
            base: "main",
            title: "chore(release): v0.1.0-rc.1",
            body: hugeBody,
        });

        expect(pull.number).toBe(7);
        const createCall = runner.calls.find((call) => call.command[2] === "create");
        expect(createCall?.command).toContain("--body-file");
        expect(createCall?.command).toContain("-");
        expect(createCall?.command).not.toContain("--body");
        expect(createCall?.stdin).toBe(hugeBody);

        const oversizedBody = `${"a".repeat(70_000)}\n`;
        await gh.openPull({
            branch: "release/0.1.0-rc.1",
            base: "main",
            title: "chore(release): v0.1.0-rc.1",
            body: oversizedBody,
        });
        const oversizedCall = runner.calls.filter((call) => call.command[2] === "create")[1];
        expect(oversizedCall?.stdin?.length).toBeLessThanOrEqual(65_536);
        expect(oversizedCall?.stdin).toContain("65,536-character pull request body limit");
    });

    it("lists open pull requests", async () => {
        const gh = forge(() =>
            ok(
                JSON.stringify([
                    {
                        number: 4,
                        headRefName: "release/1.2.3",
                        baseRefName: "main",
                        title: "chore(release): v1.2.3",
                        state: "OPEN",
                        headRefOid: "head123",
                        baseRefOid: "base123",
                    },
                ]),
            ),
        );

        expect(await gh.pullRequests()).toEqual([
            {
                id: "4",
                number: 4,
                branch: "release/1.2.3",
                base: "main",
                title: "chore(release): v1.2.3",
                state: "open",
                headSha: "head123",
                baseSha: "base123",
                mergeSha: undefined,
            },
        ]);
    });

    it("maps check runs and commit statuses", async () => {
        const gh = forge((command) => {
            if (command.join(" ").includes("check-runs")) {
                return ok(
                    JSON.stringify({
                        check_runs: [
                            {
                                name: "CI Passed",
                                status: "completed",
                                conclusion: "success",
                                completed_at: "2026-01-01T00:00:00Z",
                                app: { slug: "github-actions" },
                            },
                        ],
                    }),
                );
            }
            return ok(
                JSON.stringify([
                    { context: "vercel", state: "success", created_at: "2026-01-01T00:00:00Z" },
                ]),
            );
        });

        expect(await gh.checks("abc")).toEqual([
            {
                name: "CI Passed",
                app: "github-actions",
                status: "completed",
                conclusion: "success",
                completedAt: "2026-01-01T00:00:00Z",
            },
            {
                name: "vercel",
                status: "completed",
                conclusion: "success",
                completedAt: "2026-01-01T00:00:00Z",
            },
        ]);
    });

    it("parses markers from issue comments", async () => {
        const gh = forge(() =>
            ok(
                JSON.stringify([
                    {
                        body: "<!-- release-sync-retry/1.2.3:abc1234 -->",
                        issue_url: "https://api.github.com/repos/acme/widget/issues/4",
                    },
                    {
                        body: "normal comment",
                        issue_url: "https://api.github.com/repos/acme/widget/issues/5",
                    },
                ]),
            ),
        );

        expect(await gh.markers("release-sync-retry/")).toEqual([
            { name: "release-sync-retry/1.2.3", commit: "abc1234", pullId: "4" },
        ]);
    });

    it("creates a tag through the refs API", async () => {
        const gh = forge(() => ok());
        expect(await gh.createTag("v1.2.3", "abc")).toBe("created");
    });

    it("skips push in dry-run", async () => {
        const runner = new FakeRunner(() => ok());
        const gh = new GitHubForge({ owner: "acme", repo: "widget", runner });
        await gh.pushRef("abc", "refs/heads/release/1.2.3", { dryRun: true });
        expect(runner.calls).toEqual([]);
    });

    it("pushes with an auth header from the token", async () => {
        const runner = new FakeRunner(() => ok());
        const gh = new GitHubForge({ owner: "acme", repo: "widget", runner, token: "t" });
        await gh.pushRef("abc", "refs/heads/release/1.2.3");
        expect(runner.calls[0]?.command).toEqual([
            "git",
            "push",
            "https://github.com/acme/widget.git",
            "abc:refs/heads/release/1.2.3",
        ]);
        expect(runner.calls[0]?.env?.GIT_CONFIG_VALUE_0).toContain("AUTHORIZATION: basic");
    });
});
