import type { CommandRunner, ManifestSync } from "@hatsu-js/plugin-api";
import type { VersionGroup, VersionFile } from "@hatsu-js/schema";
import type { System } from "@omni-oss/system-interface";
import {
    ManifestSyncError,
    readManifestVersion,
    readPatternVersion,
    writeManifestVersion,
    writePatternVersion,
} from "./codec.ts";

export interface BuiltinManifestSyncOptions {
    readonly system: System;
    readonly runner?: CommandRunner;
}

type WritableFile = Exclude<VersionFile, { kind: "lockfile" }>;

function isWritable(file: VersionFile): file is WritableFile {
    return file.kind === "manifest" || file.kind === "pattern";
}

async function readIfExists(system: System, path: string): Promise<string | null> {
    return (await system.fs.pathExists(path)) ? await system.fs.readFileAsString(path) : null;
}

function applyNext(file: WritableFile, content: string, version: string): string {
    return file.kind === "manifest"
        ? writeManifestVersion(file.path, content, version, file.field)
        : writePatternVersion(file, content, version);
}

function readCurrent(file: WritableFile, content: string): string {
    return file.kind === "manifest"
        ? readManifestVersion(file.path, content, file.field)
        : readPatternVersion(file, content);
}

/** The built-in ManifestSync: exact declared paths, no directory scanning. */
export class BuiltinManifestSync implements ManifestSync {
    readonly id = "builtin";

    private readonly options: BuiltinManifestSyncOptions;

    constructor(options: BuiltinManifestSyncOptions) {
        this.options = options;
    }

    async read(groups: readonly VersionGroup[]): Promise<Record<string, string>> {
        const versions: Record<string, string> = {};
        for (const group of groups) {
            for (const file of group.files) {
                if (!isWritable(file)) continue;
                const content = await this.options.system.fs.readFileAsString(file.path);
                versions[file.path] = readCurrent(file, content);
            }
        }
        return versions;
    }

    async write(group: VersionGroup, version: string): Promise<string[]> {
        return this.writeAll([group], version);
    }

    async writeAll(groups: readonly VersionGroup[], version: string): Promise<string[]> {
        const changed: string[] = [];
        for (const group of groups) {
            for (const file of group.files) {
                if (!isWritable(file)) continue;
                const content = await this.options.system.fs.readFileAsString(file.path);
                const next = applyNext(file, content, version);
                if (next !== content) {
                    await this.options.system.fs.writeStringToFile(file.path, next);
                    changed.push(file.path);
                }
            }
        }

        const refreshed = new Set<string>();
        for (const group of groups) {
            for (const file of group.files) {
                if (file.kind !== "lockfile") continue;
                const key = JSON.stringify([file.path, file.refresh]);
                if (refreshed.has(key)) continue;
                refreshed.add(key);
                if (!this.options.runner) {
                    throw new ManifestSyncError(
                        `${file.path}: a command runner is required to refresh a lockfile`,
                    );
                }
                const before = await readIfExists(this.options.system, file.path);
                const result = await this.options.runner.run(file.refresh);
                if (result.code !== 0) {
                    throw new ManifestSyncError(
                        `${file.path}: refresh failed with ${result.code}: ${result.stderr.trim()}`,
                    );
                }
                const after = await readIfExists(this.options.system, file.path);
                if (after !== before && !changed.includes(file.path)) changed.push(file.path);
            }
        }

        return changed;
    }

    async check(group: VersionGroup, version: string): Promise<string[]> {
        const changed: string[] = [];
        for (const file of group.files) {
            if (!isWritable(file)) continue;
            const content = await this.options.system.fs.readFileAsString(file.path);
            if (applyNext(file, content, version) !== content) changed.push(file.path);
        }
        return changed;
    }
}
