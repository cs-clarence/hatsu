import path from "node:path";
import { GitHubForge } from "@hatsu-js/adapters-github";
import type { CommandRunner } from "@hatsu-js/plugin-api";
import type { ReleaseConfig } from "@hatsu-js/schema";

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
    return driverCount(config) === 1 ? `release/${version}` : `release/${line}/${version}`;
}

export function tagName(config: ReleaseConfig, line: string, version: string): string {
    const driver = config.versioning.groups[line];
    if (!driver || driver.role !== "driver" || !driver.tag) {
        throw new Error(`${line} is not a driver with a tag template`);
    }
    const [major, minor] = version.split(".").slice(0, 2);
    return driver.tag
        .replaceAll("{{version}}", version)
        .replaceAll("{{X.Y}}", `${major}.${minor}`)
        .replaceAll("{{X}}", String(major))
        .replaceAll("{{package}}", path.basename(line))
        .replaceAll("{{channel}}", "");
}

export function releaseInfo(
    config: ReleaseConfig,
    branch: string,
): { line: string; version: string } | null {
    const match = /^release\/(?:([^/]+)\/)?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(branch);
    if (!match) return null;
    const version = match[2]!;
    if (match[1]) return { line: match[1], version };
    const drivers = Object.entries(config.versioning.groups)
        .filter(([, group]) => group.role === "driver")
        .map(([name]) => name);
    return drivers.length === 1 ? { line: drivers[0]!, version } : null;
}
