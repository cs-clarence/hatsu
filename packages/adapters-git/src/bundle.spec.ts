import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { describe, expect, it } from "vitest";
import { BundleInspector } from "./bundle.ts";

function git(cwd: string, ...args: string[]): string {
    return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

describe("BundleInspector", () => {
    it("reads a bundle without checking it out", async () => {
        const root = mkdtempSync(path.join(os.tmpdir(), "hatsu-inspect-"));
        try {
            git(root, "init", "-q", "-b", "main");
            git(root, "config", "user.name", "Test");
            git(root, "config", "user.email", "test@example.com");
            writeFileSync(path.join(root, "package.json"), '{\n    "version": "0.0.0"\n}\n');
            git(root, "add", ".");
            git(root, "commit", "-q", "-m", "chore: base");
            const base = git(root, "rev-parse", "HEAD");

            writeFileSync(path.join(root, "package.json"), '{\n    "version": "1.0.0"\n}\n');
            git(root, "add", ".");
            git(root, "commit", "-q", "-m", "chore(release): v1.0.0");
            const head = git(root, "rev-parse", "HEAD");
            const bundle = path.join(root, "release.bundle");
            git(root, "bundle", "create", bundle, "HEAD");

            const inspected = await new BundleInspector(new NodeCommandRunner()).inspect(
                bundle,
                base,
            );

            expect(inspected.commit.hash).toBe(head);
            expect(inspected.commit.parents).toEqual([base]);
            expect(inspected.commit.files).toEqual([
                {
                    path: "package.json",
                    status: "modified",
                    mode: "100644",
                    oldMode: "100644",
                    lines: ['    "version": "0.0.0"', '    "version": "1.0.0"'],
                },
            ]);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
