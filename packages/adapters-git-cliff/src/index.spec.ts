import type { CommandResult, CommandRunner, EngineContext } from "@hatsu-js/plugin-api";
import { configSchema, type Channel } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { GitCliffEngine } from "./index.ts";

class FakeRunner implements CommandRunner {
    readonly calls: string[][] = [];
    private readonly handler: (command: readonly string[]) => CommandResult;

    constructor(handler: (command: readonly string[]) => CommandResult) {
        this.handler = handler;
    }
    async run(command: readonly string[]) {
        this.calls.push([...command]);
        return this.handler(command);
    }
}

const channel: Channel = {
    name: "stable",
    rank: 1,
    preRelease: null,
    supports: ["major", "minor", "patch"],
    targets: { npm: { exact: true, tag: "latest" } },
    trigger: "tag",
    versionScheme: "counter",
};

function config(
    options: {
        readonly tag?: string;
        readonly files?: { path: string; kind: "manifest" }[];
        readonly trigger?: { from: "paths"; include?: string[]; exclude?: string[] };
        readonly scope?: string[];
        readonly engineOptions?: Record<string, unknown>;
    } = {},
) {
    return configSchema.parse({
        repository: { forge: "github", owner: "acme", name: "widget", tagPrefix: "v" },
        engine: { adapter: "git-cliff", options: options.engineOptions },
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
                    versionSource: "package.json",
                    trigger: options.trigger ?? { from: "paths", include: ["src/**"] },
                    tag: options.tag ?? "v{{version}}",
                    files: options.files ?? [{ path: "package.json", kind: "manifest" }],
                    changelog: {
                        path: "CHANGELOG.md",
                        ...(options.scope ? { scope: options.scope } : {}),
                    },
                },
            },
        },
    });
}

function context(options: Parameters<typeof config>[0] = {}): EngineContext {
    return { config: config(options), line: "core" };
}

const ok = (stdout: string, stderr = ""): CommandResult => ({ code: 0, stdout, stderr });

describe("GitCliffEngine", () => {
    it("prints the bumped version for the line tag pattern and trigger paths", async () => {
        const runner = new FakeRunner(() =>
            ok("v0.2.0\n", 'WARN "cliff.toml" is not found, using the default configuration'),
        );
        const engine = new GitCliffEngine(runner);

        expect(await engine.detect(context(), channel)).toBe("0.2.0");
        expect(runner.calls[0]).toEqual([
            "git-cliff",
            "--bumped-version",
            "--offline",
            "--tag-pattern",
            "^v(?P<version>\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?)$",
            "--include-path",
            "src/**",
        ]);
    });

    it("uses the group tag template for a package tag", async () => {
        const runner = new FakeRunner(() => ok("@acme/a@1.3.0\n"));
        const engine = new GitCliffEngine(runner);
        const tagged = context({ tag: "@acme/a@{{version}}" });

        expect(await engine.detect(tagged, channel)).toBe("1.3.0");
        expect(runner.calls[0]?.[4]).toBe(
            "^@acme/a@(?P<version>\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?)$",
        );
    });

    it("retries with an optional prefix on the first release", async () => {
        let call = 0;
        const runner = new FakeRunner(() => {
            call += 1;
            return call === 1
                ? {
                      code: 1,
                      stdout: "",
                      stderr: "Changelog error: `Next version (0.1.0) does not match the tag pattern`",
                  }
                : ok("v0.1.0\n");
        });

        expect(await new GitCliffEngine(runner).detect(context(), channel)).toBe("0.1.0");
        expect(runner.calls).toHaveLength(2);
        expect(runner.calls[1]?.[4]).toBe(
            "^(?:v)?(?P<version>\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?)$",
        );
    });

    it("strips pre-release suffixes from git-cliff output so core owns the channel counter", async () => {
        const runner = new FakeRunner(() => ok("v0.2.0-rc.3\n"));
        const engine = new GitCliffEngine(runner);

        expect(await engine.detect(context(), channel)).toBe("0.2.0");
    });

    it("returns null when there is nothing to bump", async () => {
        const runner = new FakeRunner(() => ok("v0.2.0\n", "There is nothing to bump"));

        expect(await new GitCliffEngine(runner).detect(context(), channel)).toBeNull();
    });

    it("fails closed on an unexpected git-cliff error", async () => {
        const runner = new FakeRunner(() => ({ code: 1, stdout: "", stderr: "boom" }));

        await expect(new GitCliffEngine(runner).detect(context(), channel)).rejects.toThrow("boom");
    });

    it("renders a range with the explicit scope", async () => {
        const runner = new FakeRunner(() => ok("changes\n"));
        const engine = new GitCliffEngine(runner);
        const scoped = context({
            files: [{ path: "packages/a/package.json", kind: "manifest" }],
            scope: ["packages/a/**"],
        });

        expect(await engine.changelog(scoped, { from: "0.1.0", to: "0.2.0" })).toBe("changes\n");
        expect(runner.calls[0]).toEqual([
            "git-cliff",
            "--tag",
            "v0.2.0",
            "--tag-pattern",
            "^v(?P<version>\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?)$",
            "--offline",
            "--include-path",
            "packages/a/**",
            "v0.1.0..HEAD",
        ]);
    });

    it("defaults the scope to the group file directories", async () => {
        const runner = new FakeRunner(() => ok("changes\n"));
        const engine = new GitCliffEngine(runner);
        const scoped = context({
            files: [{ path: "packages/a/package.json", kind: "manifest" }],
        });

        await engine.changelog(scoped, { from: null, to: "0.2.0" });
        expect(runner.calls[0]).toContain("packages/a/**");
        expect(runner.calls[0]).toContain("--unreleased");
    });

    it("passes the configured cliff.toml", async () => {
        const runner = new FakeRunner(() => ok("changes\n"));
        const engine = new GitCliffEngine(runner);

        await engine.changelog(context({ engineOptions: { config: "cliff.toml" } }), {
            from: "0.1.0",
            to: "0.2.0",
        });
        expect(runner.calls[0]).toContain("--config");
        expect(runner.calls[0]).toContain("cliff.toml");
    });
});
