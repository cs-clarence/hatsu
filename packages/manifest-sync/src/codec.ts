import type { VersionFile } from "@hatsu-js/schema";
import JSONC from "comment-json";
import TOML from "smol-toml";
import YAML from "yaml";

export type ManifestFormat = "json" | "yaml" | "toml";

export class ManifestSyncError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ManifestSyncError";
    }
}

export function manifestFormat(filePath: string): ManifestFormat {
    if (filePath.endsWith(".json") || filePath.endsWith(".jsonc")) return "json";
    if (filePath.endsWith(".yaml") || filePath.endsWith(".yml")) return "yaml";
    if (filePath.endsWith(".toml")) return "toml";
    throw new ManifestSyncError(`unsupported manifest format: ${filePath}`);
}

function parseManifest(filePath: string, content: string): Record<string, unknown> {
    try {
        switch (manifestFormat(filePath)) {
            case "json":
                return JSONC.parse(content) as Record<string, unknown>;
            case "yaml":
                return YAML.parse(content) as Record<string, unknown>;
            case "toml":
                return TOML.parse(content) as Record<string, unknown>;
        }
    } catch (error) {
        throw new ManifestSyncError(
            `cannot parse ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
}

function serializeManifest(filePath: string, value: Record<string, unknown>): string {
    switch (manifestFormat(filePath)) {
        case "json":
            return `${JSONC.stringify(value, null, 4)}\n`;
        case "yaml":
            return YAML.stringify(value);
        case "toml":
            return TOML.stringify(value);
    }
}

export function readManifestVersion(filePath: string, content: string): string {
    const parsed = parseManifest(filePath, content);
    if (typeof parsed.version !== "string") {
        throw new ManifestSyncError(`${filePath} has no string version field`);
    }
    return parsed.version;
}

export function writeManifestVersion(filePath: string, content: string, version: string): string {
    const parsed = parseManifest(filePath, content);
    if (typeof parsed.version !== "string") {
        throw new ManifestSyncError(`${filePath} has no string version field`);
    }
    parsed.version = version;
    return serializeManifest(filePath, parsed);
}

type PatternFile = Extract<VersionFile, { kind: "pattern" }>;

function patternRegex(pattern: string): RegExp {
    try {
        return new RegExp(pattern, "m");
    } catch (error) {
        throw new ManifestSyncError(
            `invalid pattern ${pattern}: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
}

export function readPatternVersion(file: PatternFile, content: string): string {
    const match = patternRegex(file.pattern).exec(content);
    const version = match?.groups?.version;
    if (!version) {
        throw new ManifestSyncError(`${file.path}: pattern did not match a version group`);
    }
    return version;
}

export function writePatternVersion(file: PatternFile, content: string, version: string): string {
    const regex = patternRegex(file.pattern);
    if (!regex.test(content)) {
        throw new ManifestSyncError(`${file.path}: pattern did not match`);
    }
    const replacement = file.replace.replaceAll("{{version}}", version);
    return content.replace(regex, () => replacement);
}
