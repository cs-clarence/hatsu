import { describe, expect, it } from "vitest";
import { buildProgram, isDryRun } from "./index.ts";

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

    it("declares pr check with --branch and --inspect", () => {
        const pr = buildProgram().commands.find((command) => command.name() === "pr");
        const check = pr?.commands.find((command) => command.name() === "check");
        expect(check?.options.map((option) => option.long)).toEqual(["--branch", "--inspect"]);
    });
});
