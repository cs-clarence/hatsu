import type { CommandResult, CommandRunner } from "@hatsu-js/plugin-api";
import { describe, expect, it } from "vitest";
import { Git } from "./index.ts";

class FakeRunner implements CommandRunner {
    readonly calls: string[][] = [];
    private readonly handler: (command: readonly string[]) => CommandResult;

    constructor(handler: (command: readonly string[]) => CommandResult) {
        this.handler = handler;
    }

    async run(command: readonly string[]): Promise<CommandResult> {
        this.calls.push([...command]);
        return this.handler(command);
    }
}

const ok = (stdout = ""): CommandResult => ({ code: 0, stdout, stderr: "" });

describe("Git", () => {
    it("reads HEAD and tags", async () => {
        const runner = new FakeRunner((command) => {
            if (command.includes("rev-parse")) return ok("abc123\n");
            if (command.includes("tag")) return ok("v1.0.0\nv1.1.0\n");
            return ok();
        });
        const git = new Git(runner);

        expect(await git.head()).toBe("abc123");
        expect(await git.tags()).toEqual(["v1.0.0", "v1.1.0"]);
    });

    it("maps name-status output to ChangedFile", async () => {
        const runner = new FakeRunner(() =>
            ok("M\tpackage.json\nA\tnew.ts\nD\told.ts\nR100\tfrom.ts\tto.ts\n"),
        );
        const git = new Git(runner);

        expect(await git.changes("base", "head")).toEqual([
            { path: "package.json", status: "modified" },
            { path: "new.ts", status: "added" },
            { path: "old.ts", status: "removed" },
            { path: "to.ts", status: "renamed" },
        ]);
    });

    it("reads a commit object", async () => {
        const runner = new FakeRunner(() => ok("abc\nparent1 parent2\ntree1\nsubject\nbody\n"));
        const git = new Git(runner);

        expect(await git.readCommit("abc")).toEqual({
            hash: "abc",
            parents: ["parent1", "parent2"],
            tree: "tree1",
            message: "subject\nbody",
        });
    });

    it("maps merge-base exit codes to ancestry", async () => {
        const gitTrue = new Git(new FakeRunner(() => ({ code: 0, stdout: "", stderr: "" })));
        const gitFalse = new Git(new FakeRunner(() => ({ code: 1, stdout: "", stderr: "" })));

        expect(await gitTrue.isAncestor("a", "b")).toBe(true);
        expect(await gitFalse.isAncestor("a", "b")).toBe(false);
    });

    it("fails closed on an unknown git error", async () => {
        const git = new Git(new FakeRunner(() => ({ code: 128, stdout: "", stderr: "bad" })));
        await expect(git.head()).rejects.toThrow("git rev-parse HEAD failed");
    });

    it("counts commits in a range or from history start", async () => {
        const runner = new FakeRunner((command) => {
            if (command.includes("v1.0.0..HEAD")) return ok("5\n");
            if (command.includes("HEAD")) return ok("12\n");
            return ok();
        });
        const git = new Git(runner);

        expect(await git.commitCount("v1.0.0", "HEAD")).toBe(5);
        expect(await git.commitCount(null, "HEAD")).toBe(12);
    });

    it("refuses to commit in dry-run", async () => {
        const git = new Git(new FakeRunner(() => ok()));
        await expect(git.commit("msg", ["package.json"], { dryRun: true })).rejects.toThrow(
            "dry-run",
        );
    });
});
