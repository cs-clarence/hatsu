import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { buildProgram, isDryRun, isMainModule } from "./index.ts";

describe("cli", () => {
    it("is named hatsu", () => {
        expect(buildProgram().name()).toBe("hatsu");
    });

    it("declares a config command", () => {
        expect(buildProgram().commands.map((command) => command.name())).toContain("config");
    });

    it("declares ci generate, check, setup, and update-pins", () => {
        const ci = buildProgram().commands.find((command) => command.name() === "ci");
        expect(ci?.commands.map((command) => command.name())).toEqual([
            "generate",
            "check",
            "setup",
            "update-pins",
        ]);
    });

    it("declares commit verify and hooks install/uninstall", () => {
        const program = buildProgram();
        const commit = program.commands.find((command) => command.name() === "commit");
        const hooks = program.commands.find((command) => command.name() === "hooks");
        expect(commit?.commands.map((command) => command.name())).toEqual(["verify"]);
        expect(hooks?.commands.map((command) => command.name())).toEqual(["install", "uninstall"]);
    });

    it("declares the release commands", () => {
        const names = buildProgram().commands.map((command) => command.name());
        for (const name of [
            "guard",
            "verify",
            "build",
            "stage",
            "smoke",
            "publish",
            "post-verify",
            "publisher",
        ]) {
            expect(names).toContain(name);
        }
    });

    it("accepts a global dry-run flag", () => {
        const program = buildProgram();
        expect(program.options.map((option) => option.long)).toContain("--dry-run");
        program.setOptionValue("dryRun", true);
        expect(isDryRun(program)).toBe(true);
    });

    it("declares --line on plan", () => {
        const plan = buildProgram().commands.find((command) => command.name() === "plan");
        expect(plan?.options.map((option) => option.long)).toContain("--line");
    });

    it("declares pr check with --branch, --inspect, and --no-publish", () => {
        const pr = buildProgram().commands.find((command) => command.name() === "pr");
        const check = pr?.commands.find((command) => command.name() === "check");
        expect(check?.options.map((option) => option.long)).toEqual([
            "--branch",
            "--inspect",
            "--no-publish",
        ]);
    });

    it("detects main module invocation through direct paths and symlinks", () => {
        const dir = mkdtempSync(path.join(os.tmpdir(), "hatsu-cli-main-"));
        try {
            const target = path.join(dir, "cli.mjs");
            const link = path.join(dir, "hatsu");
            const other = path.join(dir, "other.mjs");
            writeFileSync(target, "");
            writeFileSync(other, "");
            symlinkSync(target, link);

            const moduleUrl = pathToFileURL(target).href;
            expect(isMainModule(moduleUrl, target)).toBe(true);
            expect(isMainModule(moduleUrl, link)).toBe(true);
            expect(isMainModule(moduleUrl, other)).toBe(false);
            expect(isMainModule(moduleUrl, path.join(dir, "missing.mjs"))).toBe(false);
            expect(isMainModule(moduleUrl, undefined)).toBe(false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
