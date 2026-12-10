// One version for everything that ships together, kept in step by the release manifest sync.
// Adapted from launchpad-kit/launchpad's tooling/versions.ts (Apache-2.0).
//
//   bun tooling/versions.ts sync <package|core> <version>   (sync the manifests and lockfile)
//   bun tooling/versions.ts check                          (repository check)
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSONC from "comment-json";

import { compareSemver } from "../packages/core/src/semver-compare.ts";

export const CORE = "core";
const NUMERIC = "(?:0|[1-9]\\d*)";
const PRERELEASE = `(?:${NUMERIC}|\\d*[A-Za-z-][0-9A-Za-z-]*)`;
const SEMVER = new RegExp(
    `^${NUMERIC}\\.${NUMERIC}\\.${NUMERIC}(?:-${PRERELEASE}(?:\\.${PRERELEASE})*)?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$`,
);
const VERSION_LINE = /^(\s*"version":\s*)"[^"]*"/m;

interface LockGroup {
    versionSource?: string;
    trigger?: { from?: string; include?: string[] };
}

interface HatsuLock {
    config?: { versioning?: { groups?: Record<string, LockGroup> } };
}

export interface Workspace {
    name: string;
    dir: string;
    version: string;
}

const readJson = (file: string) =>
    JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;

function hatsuGroups(root: string): Record<string, LockGroup> {
    const lock = JSON.parse(
        readFileSync(path.join(root, "hatsu.config.lock.json"), "utf8"),
    ) as HatsuLock;
    return lock.config?.versioning?.groups ?? {};
}

export function independentPackages(root: string): Map<string, string> {
    const found = new Map<string, string>();
    for (const [name, entry] of Object.entries(hatsuGroups(root))) {
        if (name !== CORE && entry.versionSource) {
            found.set(name, path.posix.normalize(path.posix.dirname(entry.versionSource)));
        }
    }
    return found;
}

export function coreIncludes(root: string): string[] {
    return hatsuGroups(root)[CORE]?.trigger?.include ?? [];
}

export function workspaces(root: string): Workspace[] {
    const rootManifest = readJson(path.join(root, "package.json"));
    const found: Workspace[] = [
        {
            name: String(rootManifest.name ?? ""),
            dir: ".",
            version: String(rootManifest.version ?? ""),
        },
    ];
    for (const pattern of (rootManifest.workspaces ?? []) as string[]) {
        if (!/^[^*]+\/\*$/.test(pattern)) {
            throw new Error(`Unsupported workspace entry "${pattern}": use the dir/* form.`);
        }
        const parent = pattern.slice(0, -2);
        if (!existsSync(path.join(root, parent))) continue;
        for (const entry of readdirSync(path.join(root, parent), { withFileTypes: true })) {
            const manifestPath = path.join(root, parent, entry.name, "package.json");
            if (!entry.isDirectory() || !existsSync(manifestPath)) continue;
            const manifest = readJson(manifestPath);
            found.push({
                name: String(manifest.name ?? entry.name),
                dir: path.posix.normalize(`${parent}/${entry.name}`),
                version: String(manifest.version ?? ""),
            });
        }
    }
    return found;
}

export function sharedWorkspaces(root: string): Workspace[] {
    const own = new Set(independentPackages(root).values());
    return workspaces(root).filter((workspace) => !own.has(workspace.dir));
}

export function covered(includes: string[], dir: string): boolean {
    return includes.some((include) => {
        const prefix = include.replace(/\/\*\*$/, "");
        return include.endsWith("/**") && (dir === prefix || dir.startsWith(`${prefix}/`));
    });
}

export function checkVersions(root: string): string[] {
    const problems: string[] = [];
    const all = workspaces(root);
    const shared = sharedWorkspaces(root);
    const includes = coreIncludes(root);
    const expected = shared[0]?.version;

    for (const workspace of all) {
        if (!SEMVER.test(workspace.version)) {
            problems.push(
                `${workspace.name} (${workspace.dir}): "${workspace.version}" is not a version`,
            );
        }
    }
    for (const workspace of shared) {
        if (workspace.version !== expected) {
            problems.push(
                `${workspace.name} (${workspace.dir}) is ${workspace.version}; the root is ${expected}`,
            );
        }
        if (workspace.dir !== "." && !covered(includes, workspace.dir)) {
            problems.push(
                `${workspace.dir} is not in the core trigger include list of hatsu.config.lock.json`,
            );
        }
    }

    const lockPath = path.join(root, "bun.lock");
    if (!existsSync(lockPath)) {
        problems.push("bun.lock is missing");
    } else {
        const lock = JSONC.parse(readFileSync(lockPath, "utf8")) as {
            workspaces?: Record<string, { version?: string }>;
        };
        for (const workspace of all) {
            if (workspace.dir === ".") continue;
            const recorded = lock.workspaces?.[workspace.dir]?.version;
            if (recorded !== workspace.version) {
                problems.push(
                    `bun.lock records ${recorded} for ${workspace.dir}; the manifest says ${workspace.version}`,
                );
            }
        }
    }
    return problems;
}

function setVersion(file: string, version: string): void {
    const text = readFileSync(file, "utf8");
    if (!VERSION_LINE.test(text)) throw new Error(`${file} has no "version" line`);
    const next = text.replace(VERSION_LINE, `$1"${version}"`);
    if ((JSON.parse(next) as { version?: string }).version !== version) {
        throw new Error(`${file}: not the top-level version`);
    }
    writeFileSync(file, next);
}

export function syncVersions(root: string, pkg: string, version: string): string[] {
    if (!SEMVER.test(version)) throw new Error(`"${version}" is not a version`);
    let dirs: string[];
    if (pkg === CORE) {
        dirs = sharedWorkspaces(root).map((workspace) => workspace.dir);
    } else {
        const dir = independentPackages(root).get(pkg);
        if (!dir) throw new Error(`${pkg} is not a package registered in hatsu.config.lock.json`);
        dirs = [dir];
    }
    for (const dir of dirs) setVersion(path.join(root, dir, "package.json"), version);
    return dirs;
}

function main(): void {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const [command, pkg, version] = process.argv.slice(2);
    if (command === "check") {
        const problems = checkVersions(root);
        for (const problem of problems) console.error(problem);
        if (problems.length > 0) process.exit(1);
        console.log("Versions agree.");
        return;
    }
    if (command === "sync" && pkg && version) {
        const dirs = syncVersions(root, pkg, version);
        console.log(`${pkg} ${version}: ${dirs.join(", ")}`);
        const lock = spawnSync("bun", ["install", "--lockfile-only"], {
            cwd: root,
            stdio: "inherit",
        });
        if (lock.status !== 0) process.exit(lock.status ?? 1);
        return;
    }
    console.error("usage: bun tooling/versions.ts sync <package|core> <version> | check");
    process.exit(2);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main();
}

export { compareSemver };
