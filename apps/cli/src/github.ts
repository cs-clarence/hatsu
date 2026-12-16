import path from "node:path";
import { GitHubForge } from "@hatsu-js/adapters-github";
import type { CommandRunner } from "@hatsu-js/plugin-api";
import type { ReleaseConfig } from "@hatsu-js/schema";

const SEMVER_CAPTURE = "(?<version>\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?)";

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function defaultBranchTemplate(config: ReleaseConfig): string {
    return driverCount(config) === 1
        ? "release/{{version}}"
        : "release/{{groupBaseName}}/{{version}}";
}

function renderBranchTemplate(template: string, group: string, version: string): string {
    const baseName = path.posix.basename(group);
    return template
        .replaceAll("{{version}}", version)
        .replaceAll("{{group}}", group)
        .replaceAll("{{groupBaseName}}", baseName);
}

export function githubForge(
    config: ReleaseConfig,
    runner: CommandRunner,
    cwd?: string,
): GitHubForge {
    if (config.repository.forge !== "github" && config.repository.forge !== "builtin/github") {
        throw new Error(`unsupported forge: ${config.repository.forge}`);
    }
    return new GitHubForge({
        owner: config.repository.owner,
        repo: config.repository.name,
        runner,
        cwd,
        token: process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN,
    });
}

export function driverCount(config: ReleaseConfig): number {
    return Object.values(config.versioning.groups).filter((group) => group.role === "driver")
        .length;
}

export function branchName(config: ReleaseConfig, line: string, version: string): string {
    const template = config.releasePr?.branchName ?? defaultBranchTemplate(config);
    return renderBranchTemplate(template, line, version);
}

function renderTagTemplate(template: string, groupName: string, version: string): string {
    const [major, minor] = version.split(".").slice(0, 2);
    const baseName = path.posix.basename(groupName);
    return template.replace(
        /\{\{(version|X\.Y|X|group|groupBaseName|channel)\}\}/g,
        (match, token) => {
            switch (token) {
                case "version":
                    return version;
                case "X.Y":
                    return `${major}.${minor}`;
                case "X":
                    return String(major);
                case "group":
                    return groupName;
                case "groupBaseName":
                    return baseName;
                case "channel":
                    return "";
                default:
                    return match;
            }
        },
    );
}

export function tagName(config: ReleaseConfig, line: string, version: string): string {
    const driver = config.versioning.groups[line];
    if (!driver || driver.role !== "driver" || !driver.tag) {
        throw new Error(`${line} is not a driver with a tag template`);
    }
    return renderTagTemplate(driver.tag, line, version);
}

export function followerTagNames(
    config: ReleaseConfig,
    line: string,
    version: string,
): { group: string; tag: string }[] {
    const result: { group: string; tag: string }[] = [];
    for (const [name, group] of Object.entries(config.versioning.groups)) {
        if (group.role !== "follower" || group.follows !== line || !group.tag) continue;
        result.push({ group: name, tag: renderTagTemplate(group.tag, name, version) });
    }
    return result;
}

function renderReleaseTemplate(
    config: ReleaseConfig,
    template: string,
    line: string,
    version: string,
): string {
    const baseName = path.posix.basename(line);
    let cachedTag: string | undefined;
    return template.replace(/\{\{(version|group|groupBaseName|tag)\}\}/g, (_match, token) => {
        switch (token) {
            case "version":
                return version;
            case "group":
                return line;
            case "groupBaseName":
                return baseName;
            case "tag":
                return (cachedTag ??= tagName(config, line, version));
            default:
                return _match;
        }
    });
}

export function prTitle(config: ReleaseConfig, line: string, version: string): string {
    const template =
        config.releasePr?.prTitle ??
        (driverCount(config) === 1
            ? "chore(release): v{{version}}"
            : "chore(release): {{group}} v{{version}}");
    return renderReleaseTemplate(config, template, line, version);
}

export function commitMessage(config: ReleaseConfig, line: string, version: string): string {
    const template = config.releasePr?.commitMessage ?? "chore(version): v{{version}}";
    return renderReleaseTemplate(config, template, line, version);
}

export function releaseInfo(
    config: ReleaseConfig,
    branch: string,
): { line: string; version: string } | null {
    const template = config.releasePr?.branchName ?? defaultBranchTemplate(config);
    const drivers = Object.entries(config.versioning.groups)
        .filter(([, group]) => group.role === "driver")
        .map(([name]) => name);

    for (const line of drivers) {
        const baseName = path.posix.basename(line);
        const pattern = new RegExp(
            `^${escapeRegex(
                template.replaceAll("{{group}}", line).replaceAll("{{groupBaseName}}", baseName),
            ).replaceAll("\\{\\{version\\}\\}", SEMVER_CAPTURE)}$`,
        );
        const match = pattern.exec(branch);
        if (match?.groups?.version) {
            return { line, version: match.groups.version };
        }
    }
    return null;
}
