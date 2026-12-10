import { describe, expect, it } from "vitest";
import { buildProgram, isDryRun } from "./index.ts";

describe("cli", () => {
    it("is named hatsu", () => {
        expect(buildProgram().name()).toBe("hatsu");
    });

    it("declares a config command", () => {
        expect(buildProgram().commands.map((command) => command.name())).toContain("config");
    });

    it("declares ci generate and ci check", () => {
        const ci = buildProgram().commands.find((command) => command.name() === "ci");
        expect(ci?.commands.map((command) => command.name())).toEqual(["generate", "check"]);
    });

    it("declares guard, verify, build, publish, and post-verify", () => {
        const names = buildProgram().commands.map((command) => command.name());
        expect(names).toContain("guard");
        expect(names).toContain("verify");
        expect(names).toContain("build");
        expect(names).toContain("publish");
        expect(names).toContain("post-verify");
        expect(names).toContain("publisher");
    });

    it("accepts a global dry-run flag", () => {
        const program = buildProgram();
        expect(program.options.map((option) => option.long)).toContain("--dry-run");
        program.setOptionValue("dryRun", true);
        expect(isDryRun(program)).toBe(true);
    });
});
