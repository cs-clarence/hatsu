import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
    ConfigError,
    checkLock,
    localConfigExists,
    readLock,
    resolveConfig,
    writeLock,
} from "./resolver.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const tempDirs: string[] = [];

const yamlConfig = `repository: { forge: github, owner: acme, name: widget }
engine: { adapter: git-cliff }
channels:
    - name: stable
      rank: 1
      preRelease: null
      supports: [major, minor, patch]
      targets: { npm: { tag: latest } }
versioning:
    groups:
        core:
            role: driver
            versionSource: package.json
            trigger: { from: paths, include: ["**"] }
            tag: "v{{version}}"
            files: [{ path: package.json, kind: manifest }]
publish:
    enabled: true
    publishers: [{ id: npm, adapter: npm }]
`;

async function tempDir(): Promise<string> {
    const dir = await mkdtemp(path.join(root, ".tmp-resolver-"));
    tempDirs.push(dir);
    return dir;
}

afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("resolveConfig", () => {
    it("resolves a YAML config and hashes it deterministically", async () => {
        const dir = await tempDir();
        await writeFile(path.join(dir, "hatsu.config.yaml"), yamlConfig);

        const first = await resolveConfig({ root: dir, env: {} });
        const second = await resolveConfig({ root: dir, env: {} });

        expect(first.problems).toEqual([]);
        expect(first.source).toBe("hatsu.config.yaml");
        expect(first.configHash).toMatch(/^sha256-[0-9a-f]{64}$/);
        expect(second.configHash).toBe(first.configHash);
        expect(first.lock?.config.repository.name).toBe("widget");
    });

    it("loads a TypeScript config", async () => {
        const dir = await tempDir();
        await writeFile(
            path.join(dir, "hatsu.config.ts"),
            `import { defineConfig } from "${path.relative(dir, path.join(root, "packages/config/src/index.ts")).replace(/\\\\/g, "/")}";

export default defineConfig({
    repository: { forge: "github", owner: "acme", name: "widget" },
    engine: { adapter: "git-cliff" },
    channels: [{ name: "stable", rank: 1, preRelease: null, supports: ["major", "minor", "patch"], targets: { npm: { tag: "latest" } } }],
    versioning: { groups: { core: { role: "driver", versionSource: "package.json", trigger: { from: "paths", include: ["**"] }, tag: "v{{version}}", files: [{ path: "package.json", kind: "manifest" }] } } },
    publish: { enabled: true, publishers: [{ id: "npm", adapter: "npm" }] },
});
`,
        );

        const result = await resolveConfig({ root: dir, env: {} });
        expect(result.problems).toEqual([]);
        expect(result.source).toBe("hatsu.config.ts");
    });

    it("hashes the allowlisted environment", async () => {
        const dir = await tempDir();
        await writeFile(path.join(dir, "hatsu.config.yaml"), yamlConfig);

        const a = await resolveConfig({ root: dir, env: { RELEASE_CONFIG_X: "1", OTHER: "nope" } });
        const b = await resolveConfig({ root: dir, env: { RELEASE_CONFIG_X: "2", OTHER: "nope" } });

        expect(a.lock?.env).toEqual({ RELEASE_CONFIG_X: "1" });
        expect(a.configHash).not.toBe(b.configHash);
    });

    it("rejects multiple sources", async () => {
        const dir = await tempDir();
        await writeFile(path.join(dir, "hatsu.config.yaml"), yamlConfig);
        await writeFile(path.join(dir, "hatsu.config.json"), "{}");

        await expect(resolveConfig({ root: dir, env: {} })).rejects.toBeInstanceOf(ConfigError);
    });

    it("returns semantic problems", async () => {
        const dir = await tempDir();
        await writeFile(
            path.join(dir, "hatsu.config.yaml"),
            yamlConfig.replace('trigger: { from: paths, include: ["**"] }', ""),
        );

        const result = await resolveConfig({ root: dir, env: {} });
        expect(result.problems.join(" ")).toContain("needs a trigger");
    });

    it("merges a local override only when requested", async () => {
        const dir = await tempDir();
        await writeFile(path.join(dir, "hatsu.config.yaml"), yamlConfig);
        await writeFile(
            path.join(dir, "hatsu.config.local.ts"),
            `export default { repository: { name: "local-widget" } };\n`,
        );

        const plain = await resolveConfig({ root: dir, env: {} });
        const local = await resolveConfig({ root: dir, env: {}, local: true });

        expect(plain.lock?.config.repository.name).toBe("widget");
        expect(local.lock?.config.repository.name).toBe("local-widget");
        expect(await localConfigExists(dir)).toBe(true);
    });

    it("writes, reads, and checks the lock", async () => {
        const dir = await tempDir();
        await writeFile(path.join(dir, "hatsu.config.yaml"), yamlConfig);
        const result = await resolveConfig({ root: dir, env: {} });
        const file = path.join(dir, "hatsu.config.lock.json");

        await writeLock(result.lock!, file);
        expect((await readLock(file)).configHash).toBe(result.configHash);
        expect(await checkLock(result, file)).toEqual([]);

        await writeFile(
            path.join(dir, "hatsu.config.yaml"),
            yamlConfig.replace("v{{version}}", "rel-{{version}}"),
        );
        const moved = await resolveConfig({ root: dir, env: {} });
        expect((await checkLock(moved, file)).join(" ")).toContain("stale");
    });
});
