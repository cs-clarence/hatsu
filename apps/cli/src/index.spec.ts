import { describe, expect, it } from "vitest";
import { buildProgram, isDryRun } from "./index.ts";

describe("cli", () => {
    it("is named hatsu", () => {
        expect(buildProgram().name()).toBe("hatsu");
    });

    it("declares a config command", () => {
        expect(buildProgram().commands.map((command) => command.name())).toContain("config");
    });

    it("accepts a global dry-run flag", () => {
        const program = buildProgram();
        expect(program.options.map((option) => option.long)).toContain("--dry-run");
        program.parse(["--dry-run", "config", "check"], { from: "user" });
        expect(isDryRun(program)).toBe(true);
    });
});
