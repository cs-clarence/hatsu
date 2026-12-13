import { describe, expect, it } from "vitest";
import { NodeCommandRunner } from "./index.ts";

describe("NodeCommandRunner", () => {
    const runner = new NodeCommandRunner();

    it("captures stdout and a successful exit", async () => {
        const result = await runner.run([process.execPath, "-e", "process.stdout.write('hello')"]);
        expect(result.code).toBe(0);
        expect(result.stdout).toBe("hello");
    });

    it("captures stderr and a non-zero exit", async () => {
        const result = await runner.run([
            process.execPath,
            "-e",
            "process.stderr.write('bad'); process.exit(3)",
        ]);
        expect(result.code).toBe(3);
        expect(result.stderr).toBe("bad");
    });

    it("honours cwd", async () => {
        const result = await runner.run(
            [process.execPath, "-e", "process.stdout.write(process.cwd())"],
            {
                cwd: "/tmp",
            },
        );
        expect(result.stdout).toBe("/tmp");
    });

    it("pipes stdin when provided", async () => {
        const result = await runner.run(
            [
                process.execPath,
                "-e",
                "const fs = require('fs'); process.stdout.write(fs.readFileSync(0, 'utf8'));",
            ],
            { stdin: "hello from stdin" },
        );
        expect(result.code).toBe(0);
        expect(result.stdout).toBe("hello from stdin");
    });
});
