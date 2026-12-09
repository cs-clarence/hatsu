import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GitHubCiRuntime } from "./runtime.ts";

const dirs: string[] = [];
afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("GitHubCiRuntime", () => {
    it("appends outputs and summaries", async () => {
        const dir = await mkdtemp(path.join(os.tmpdir(), "hatsu-runtime-"));
        dirs.push(dir);
        const output = path.join(dir, "output");
        const summary = path.join(dir, "summary");
        const runtime = new GitHubCiRuntime({
            env: { GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary },
        });

        await runtime.setOutput("version", "1.2.3");
        await runtime.setOutput("line", "core");
        await runtime.summary("## Release 1.2.3");

        expect(await readFile(output, "utf8")).toBe("version=1.2.3\nline=core\n");
        expect(await readFile(summary, "utf8")).toBe("## Release 1.2.3\n");
    });
});
