import type { CommandRunner } from "@hatsu-js/plugin-api";
import type { VersionGroup } from "@hatsu-js/schema";
import { VirtualSystem } from "@omni-oss/system-interface";
import { describe, expect, it } from "vitest";
import { BuiltinManifestSync } from "./manifest-sync.ts";

async function systemAt(path = "/repo") {
    const system = await VirtualSystem.create();
    await system.fs.createDirectory(path, { recursive: true });
    await system.proc.setCurrentDir(path);
    return system;
}

function groupOf(files: VersionGroup["files"]): VersionGroup {
    return {
        role: "driver",
        versionSource: "package.json",
        trigger: { from: "paths", include: ["**"] },
        tag: "v{{version}}",
        files,
    };
}

describe("BuiltinManifestSync", () => {
    it("reads, writes, and checks a JSON manifest", async () => {
        const system = await systemAt();
        await system.fs.writeStringToFile(
            "package.json",
            '{\n    "name": "widget",\n    "version": "0.0.0"\n}\n',
        );
        const sync = new BuiltinManifestSync({ system });
        const group = groupOf([{ path: "package.json", kind: "manifest" }]);

        expect(await sync.read([group])).toEqual({ "package.json": "0.0.0" });
        expect(await sync.check(group, "1.0.0")).toEqual(["package.json"]);
        expect(await sync.write(group, "1.0.0")).toEqual(["package.json"]);
        expect(JSON.parse(await system.fs.readFileAsString("package.json")).version).toBe("1.0.0");
        expect(await sync.check(group, "1.0.0")).toEqual([]);
    });

    it("preserves JSON comments", async () => {
        const system = await systemAt();
        await system.fs.writeStringToFile(
            "package.jsonc",
            '{\n    // keep me\n    "version": "0.0.0"\n}\n',
        );
        const sync = new BuiltinManifestSync({ system });
        const group = groupOf([{ path: "package.jsonc", kind: "manifest" }]);

        await sync.write(group, "1.2.3");

        expect(await system.fs.readFileAsString("package.jsonc")).toContain("// keep me");
    });

    it("writes YAML and TOML manifests", async () => {
        const system = await systemAt();
        await system.fs.writeStringToFile("package.yaml", 'name: widget\nversion: "0.0.0"\n');
        await system.fs.writeStringToFile("Cargo.toml", 'name = "widget"\nversion = "0.0.0"\n');
        const sync = new BuiltinManifestSync({ system });
        const yaml = groupOf([{ path: "package.yaml", kind: "manifest" }]);
        const toml = groupOf([{ path: "Cargo.toml", kind: "manifest" }]);

        await sync.write(yaml, "1.0.0");
        await sync.write(toml, "1.0.0");

        expect(await sync.read([yaml, toml])).toEqual({
            "package.yaml": "1.0.0",
            "Cargo.toml": "1.0.0",
        });
    });

    it("rewrites a pattern line from its template", async () => {
        const system = await systemAt();
        await system.fs.createDirectory("src", { recursive: true });
        await system.fs.writeStringToFile("src/version.ts", 'export const VERSION = "0.0.0";\n');
        const sync = new BuiltinManifestSync({ system });
        const pattern = groupOf([
            {
                path: "src/version.ts",
                kind: "pattern",
                pattern: 'export const VERSION = "(?<version>[^"]+)"',
                replace: 'export const VERSION = "{{version}}"',
            },
        ]);

        await sync.write(pattern, "2.0.0");

        expect(await system.fs.readFileAsString("src/version.ts")).toBe(
            'export const VERSION = "2.0.0";\n',
        );
        expect(await sync.read([pattern])).toEqual({ "src/version.ts": "2.0.0" });
    });

    it("refreshes a lockfile and reports it as changed", async () => {
        const system = await systemAt();
        await system.fs.writeStringToFile("package.json", '{"version": "0.0.0"}');
        await system.fs.writeStringToFile("bun.lock", "old");
        const runner: CommandRunner = {
            async run() {
                await system.fs.writeStringToFile("bun.lock", "new");
                return { code: 0, stdout: "", stderr: "" };
            },
        };
        const sync = new BuiltinManifestSync({ system, runner });
        const lock = groupOf([
            { path: "package.json", kind: "manifest" },
            { path: "bun.lock", kind: "lockfile", refresh: ["bun", "install"] },
        ]);

        expect(await sync.write(lock, "1.0.0")).toEqual(["package.json", "bun.lock"]);
        expect(await system.fs.readFileAsString("bun.lock")).toBe("new");
    });

    it("fails closed without a version field", async () => {
        const system = await systemAt();
        await system.fs.writeStringToFile("package.json", '{"name": "widget"}');
        const sync = new BuiltinManifestSync({ system });
        const group = groupOf([{ path: "package.json", kind: "manifest" }]);

        await expect(sync.check(group, "1.0.0")).rejects.toThrow("no string version");
    });

    it("fails closed when a lockfile needs a runner", async () => {
        const system = await systemAt();
        await system.fs.writeStringToFile("package.json", '{"version": "0.0.0"}');
        const sync = new BuiltinManifestSync({ system });
        const lock = groupOf([
            { path: "package.json", kind: "manifest" },
            { path: "bun.lock", kind: "lockfile", refresh: ["bun", "install"] },
        ]);

        await expect(sync.write(lock, "1.0.0")).rejects.toThrow("command runner");
    });

    it("reads and writes nested manifest fields via dotted field paths", async () => {
        const system = await systemAt();
        await system.fs.writeStringToFile(
            "Cargo.toml",
            '[package]\nname = "widget"\nversion = "0.1.0"\n',
        );
        await system.fs.writeStringToFile(
            "pyproject.toml",
            '[project]\nname = "widget"\nversion = "0.1.0"\n',
        );
        const sync = new BuiltinManifestSync({ system });
        const group = groupOf([
            { path: "Cargo.toml", kind: "manifest", field: "package.version" },
            { path: "pyproject.toml", kind: "manifest", field: "project.version" },
        ]);

        expect(await sync.read([group])).toEqual({
            "Cargo.toml": "0.1.0",
            "pyproject.toml": "0.1.0",
        });
        expect(await sync.write(group, "0.2.0")).toEqual(["Cargo.toml", "pyproject.toml"]);
        expect(await sync.read([group])).toEqual({
            "Cargo.toml": "0.2.0",
            "pyproject.toml": "0.2.0",
        });
    });

    it("rejects invalid or missing nested manifest field paths", async () => {
        const system = await systemAt();
        await system.fs.writeStringToFile("Cargo.toml", '[package]\nname = "widget"\n');
        const sync = new BuiltinManifestSync({ system });

        await expect(
            sync.read([
                groupOf([{ path: "Cargo.toml", kind: "manifest", field: "package.version" }]),
            ]),
        ).rejects.toThrow("no string package.version");
        await expect(
            sync.read([
                groupOf([{ path: "Cargo.toml", kind: "manifest", field: "__proto__.version" }]),
            ]),
        ).rejects.toThrow("invalid manifest field path");
    });

    it("preserves comments and formatting across JSONC, YAML, TOML, and XML round-trips", async () => {
        const system = await systemAt();
        const jsonc = `{\n  // keep this comment\n  "name": "widget",\n  "version": "0.1.0",\n}\n`;
        const yaml = `# keep yaml comment\nname: widget\nversion: "0.1.0" # inline\n`;
        const toml = `# keep toml comment\n[package]\nname = "widget"\nversion = '0.1.0' # single-quoted\n`;
        const pom = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- maven header -->\n<project xmlns="http://maven.apache.org/POM/4.0.0">\n  <artifactId>widget</artifactId>\n  <version>0.1.0</version>\n</project>\n`;
        const csproj = `<Project Sdk="Microsoft.NET.Sdk">\n  <!-- dotnet props -->\n  <PropertyGroup>\n    <TargetFramework>net9.0</TargetFramework>\n    <Version>0.1.0</Version>\n  </PropertyGroup>\n</Project>\n`;

        await system.fs.writeStringToFile("config.jsonc", jsonc);
        await system.fs.writeStringToFile("Chart.yaml", yaml);
        await system.fs.writeStringToFile("Cargo.toml", toml);
        await system.fs.writeStringToFile("pom.xml", pom);
        await system.fs.writeStringToFile("Widget.csproj", csproj);

        const sync = new BuiltinManifestSync({ system });
        const group = groupOf([
            { path: "config.jsonc", kind: "manifest" },
            { path: "Chart.yaml", kind: "manifest" },
            { path: "Cargo.toml", kind: "manifest", field: "package.version" },
            { path: "pom.xml", kind: "manifest", field: "project.version" },
            { path: "Widget.csproj", kind: "manifest", field: "Project.PropertyGroup.Version" },
        ]);

        expect(await sync.read([group])).toEqual({
            "config.jsonc": "0.1.0",
            "Chart.yaml": "0.1.0",
            "Cargo.toml": "0.1.0",
            "pom.xml": "0.1.0",
            "Widget.csproj": "0.1.0",
        });

        await sync.write(group, "1.2.3");

        expect(await system.fs.readFileAsString("config.jsonc")).toBe(
            jsonc.replace("0.1.0", "1.2.3"),
        );
        expect(await system.fs.readFileAsString("Chart.yaml")).toBe(yaml.replace("0.1.0", "1.2.3"));
        expect(await system.fs.readFileAsString("Cargo.toml")).toBe(toml.replace("0.1.0", "1.2.3"));
        expect(await system.fs.readFileAsString("pom.xml")).toBe(pom.replace("0.1.0", "1.2.3"));
        expect(await system.fs.readFileAsString("Widget.csproj")).toBe(
            csproj.replace("0.1.0", "1.2.3"),
        );
    });

    it("refreshes lockfiles only after all groups' manifests are written", async () => {
        const system = await systemAt();
        await system.fs.createDirectory("packages/core", { recursive: true });
        await system.fs.createDirectory("packages/react", { recursive: true });
        await system.fs.writeStringToFile(
            "packages/core/package.json",
            '{"name": "@pkg/core", "version": "0.1.0"}\n',
        );
        await system.fs.writeStringToFile(
            "packages/react/package.json",
            '{"name": "@pkg/react", "version": "0.1.0"}\n',
        );
        await system.fs.writeStringToFile("bun.lock", "core=0.1.0 react=0.1.0");

        let refreshCount = 0;
        const runner: CommandRunner = {
            async run() {
                refreshCount += 1;
                const core = JSON.parse(
                    await system.fs.readFileAsString("packages/core/package.json"),
                ).version;
                const react = JSON.parse(
                    await system.fs.readFileAsString("packages/react/package.json"),
                ).version;
                await system.fs.writeStringToFile("bun.lock", `core=${core} react=${react}`);
                return { code: 0, stdout: "", stderr: "" };
            },
        };
        const sync = new BuiltinManifestSync({ system, runner });
        const driver = groupOf([
            { path: "packages/core/package.json", kind: "manifest" },
            { path: "bun.lock", kind: "lockfile", refresh: ["bun", "install", "--lockfile-only"] },
        ]);
        const follower: VersionGroup = {
            role: "follower",
            follows: "core",
            files: [
                { path: "packages/react/package.json", kind: "manifest" },
                {
                    path: "bun.lock",
                    kind: "lockfile",
                    refresh: ["bun", "install", "--lockfile-only"],
                },
            ],
        };

        const changed = await sync.writeAll([driver, follower], "0.2.0");

        expect(changed).toEqual([
            "packages/core/package.json",
            "packages/react/package.json",
            "bun.lock",
        ]);
        expect(refreshCount).toBe(1);
        expect(await system.fs.readFileAsString("bun.lock")).toBe("core=0.2.0 react=0.2.0");
    });
});
