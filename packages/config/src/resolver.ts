import path from "node:path";
import { pathToFileURL } from "node:url";
import { configProblems, type Problems } from "@hatsu-js/core";
import { configSchema, lockSchema, type ReleaseConfig, type ConfigLock } from "@hatsu-js/schema";
import { OptimizedSystem, type System } from "@omni-oss/system-interface";
import YAML from "yaml";
import { sha256Canonical } from "./canonical.ts";
import { mergeConfig, type ConfigPartial } from "./merge.ts";

export const CONFIG_SOURCES = [
    "hatsu.config.ts",
    "hatsu.config.yaml",
    "hatsu.config.json",
] as const;
export const LOCK_FILE = "hatsu.config.lock.json";
export const LOCAL_CONFIG = "hatsu.config.local.ts";

export class ConfigError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ConfigError";
    }
}

export interface ResolveOptions {
    readonly root?: string;
    readonly env?: Record<string, string | undefined>;
    readonly system?: System;
    /** Merge hatsu.config.local.ts; only valid for a development lock. */
    readonly local?: boolean;
}

export interface ResolveResult {
    readonly source: string;
    readonly config: ReleaseConfig | null;
    readonly configHash: string | null;
    readonly env: Record<string, string>;
    readonly lock: ConfigLock | null;
    readonly problems: Problems;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizePlugins(plugins: unknown): unknown {
    if (plugins === undefined) return undefined;
    const entries: { id: string; options?: Record<string, unknown> }[] = [];
    const add = (id: unknown, options: unknown) => {
        if (typeof id !== "string" || id.length === 0) return;
        entries.push({
            id,
            ...(isRecord(options) ? { options } : {}),
        });
    };

    if (Array.isArray(plugins)) {
        for (const entry of plugins) {
            if (typeof entry === "string") add(entry, undefined);
            else if (isRecord(entry) && typeof entry.id === "string") add(entry.id, entry.options);
            else if (isRecord(entry)) {
                for (const [id, options] of Object.entries(entry)) add(id, options);
            }
        }
    } else if (isRecord(plugins)) {
        for (const [id, options] of Object.entries(plugins)) add(id, options);
    }

    return entries.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

function filteredEnv(env: Record<string, string | undefined>): Record<string, string> {
    return Object.fromEntries(
        Object.entries(env)
            .filter(([key]) => /^RELEASE_CONFIG_[A-Z0-9_]+$/.test(key))
            .map(([key, value]) => [key, value ?? ""])
            .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
    );
}

async function importTs(file: string): Promise<unknown> {
    const module = (await import(`${pathToFileURL(file).href}?t=${Date.now()}`)) as {
        default?: unknown;
    };
    return module.default ?? module;
}

async function loadSource(source: string, root: string, system: System): Promise<unknown> {
    const file = path.join(root, source);
    if (source.endsWith(".ts")) return importTs(file);
    const text = await system.fs.readFileAsString(file);
    if (source.endsWith(".yaml")) return YAML.parse(text) as unknown;
    return JSON.parse(text) as unknown;
}

export async function resolveConfig(options: ResolveOptions = {}): Promise<ResolveResult> {
    const root = path.resolve(options.root ?? process.cwd());
    const system = options.system ?? (await OptimizedSystem.create());
    const present: string[] = [];
    for (const source of CONFIG_SOURCES) {
        if (await system.fs.pathExists(path.join(root, source))) present.push(source);
    }
    if (present.length === 0) {
        throw new ConfigError(`no config found; expected one of ${CONFIG_SOURCES.join(", ")}`);
    }
    if (present.length > 1) {
        throw new ConfigError(`found multiple configs (${present.join(", ")}); keep exactly one`);
    }

    const source = present[0]!;
    let raw = await loadSource(source, root, system);
    if (options.local && (await system.fs.pathExists(path.join(root, LOCAL_CONFIG)))) {
        const local = await importTs(path.join(root, LOCAL_CONFIG));
        if (!isRecord(raw) || !isRecord(local)) {
            throw new ConfigError("a local override must export a config object");
        }
        raw = mergeConfig(raw as ConfigPartial, local as ConfigPartial);
    }

    const withPlugins = isRecord(raw) ? { ...raw, plugins: normalizePlugins(raw.plugins) } : raw;
    const parsed = configSchema.safeParse(withPlugins);
    const env = filteredEnv(options.env ?? process.env);
    if (!parsed.success) {
        return {
            source,
            config: null,
            configHash: null,
            env,
            lock: null,
            problems: parsed.error.issues.map(
                (issue) => `${issue.path.join(".") || "config"}: ${issue.message}`,
            ),
        };
    }

    const semantic = configProblems(parsed.data);
    if (semantic.length > 0) {
        return {
            source,
            config: parsed.data,
            configHash: sha256Canonical({ config: parsed.data, env }),
            env,
            lock: null,
            problems: semantic,
        };
    }

    const configHash = sha256Canonical({ config: parsed.data, env });
    const lock: ConfigLock = {
        schemaVersion: 1,
        source,
        env,
        configHash,
        config: parsed.data,
    };

    return { source, config: parsed.data, configHash, env, lock, problems: [] };
}

export async function writeLock(lock: ConfigLock, file: string, system?: System): Promise<void> {
    const fs = system ?? (await OptimizedSystem.create());
    await fs.fs.createDirectory(path.dirname(file), { recursive: true });
    await fs.fs.writeStringToFile(file, `${JSON.stringify(lock, null, 4)}\n`);
}

export async function readLock(file: string, system?: System): Promise<ConfigLock> {
    const fs = system ?? (await OptimizedSystem.create());
    if (!(await fs.fs.pathExists(file))) throw new ConfigError(`lock is missing: ${file}`);
    let raw: unknown;
    try {
        raw = JSON.parse(await fs.fs.readFileAsString(file));
    } catch (error) {
        throw new ConfigError(
            `lock is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
    const parsed = lockSchema.safeParse(raw);
    if (!parsed.success) {
        throw new ConfigError(
            `lock is invalid: ${parsed.error.issues.map((issue) => issue.message).join("; ")}`,
        );
    }
    return parsed.data;
}

export async function checkLock(
    result: ResolveResult,
    file: string,
    system?: System,
): Promise<Problems> {
    if (result.problems.length > 0) return result.problems;
    const lock = await readLock(file, system);
    const problems: Problems = [];
    if (lock.source !== result.source) {
        problems.push(`lock source is ${lock.source}, current source is ${result.source}`);
    }
    if (lock.configHash !== result.configHash) {
        problems.push("lock is stale; run `hatsu config resolve`");
    }
    return problems;
}

export async function localConfigExists(root: string, system?: System): Promise<boolean> {
    const fs = system ?? (await OptimizedSystem.create());
    return fs.fs.pathExists(path.join(root, LOCAL_CONFIG));
}
