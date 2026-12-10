import {
    checkManagedBlock,
    effectiveCommits,
    syncManagedBlock,
    type Problems,
} from "@hatsu-js/core";
import type { Commits, ReleaseConfig } from "@hatsu-js/schema";

const COMMAND = "hatsu config sync";

function tomlString(value: string): string {
    return JSON.stringify(value);
}

export function cliffConfigPath(config: ReleaseConfig): string {
    const custom = config.engine.options?.config;
    return typeof custom === "string" && custom.length > 0 ? custom : "cliff.toml";
}

export function renderCliffGitBlock(commits?: Commits): string {
    const { types } = effectiveCommits(commits);
    const parsers = types.map((entry) => {
        const message = tomlString(`^${entry.type}`);
        if (entry.skip) return `    { message = ${message}, skip = true },`;
        const group = tomlString(entry.group ?? entry.type);
        return `    { message = ${message}, group = ${group} },`;
    });
    return [
        "conventional_commits = true",
        "protect_breaking_commits = true",
        "commit_parsers = [",
        ...parsers,
        "]",
    ].join("\n");
}

export function renderCliffBumpBlock(commits?: Commits): string {
    const { types } = effectiveCommits(commits);
    const featIsMinor = types.some((entry) => entry.type === "feat" && entry.bump === "minor");
    const majorTypes = types
        .filter((entry) => entry.bump === "major" && !entry.skip)
        .map((entry) => entry.type);
    const minorTypes = types
        .filter(
            (entry) =>
                entry.bump === "minor" && !entry.skip && !(featIsMinor && entry.type === "feat"),
        )
        .map((entry) => entry.type);

    const lines = [
        `features_always_bump_minor = ${featIsMinor ? "true" : "false"}`,
        "breaking_always_bump_major = true",
    ];
    if (majorTypes.length > 0) {
        lines.push(`custom_major_increment_regex = ${tomlString(`^(${majorTypes.join("|")})`)}`);
    }
    if (minorTypes.length > 0) {
        lines.push(`custom_minor_increment_regex = ${tomlString(`^(${minorTypes.join("|")})`)}`);
    }
    return lines.join("\n");
}

/** Update the Hatsu-managed `[git]` and `[bump]` blocks in a `cliff.toml` document. */
export function syncCliffConfig(content: string, commits?: Commits): string {
    const withGit = syncManagedBlock(content, "git", COMMAND, renderCliffGitBlock(commits), {
        afterHeader: "[git]",
    });
    return syncManagedBlock(withGit, "bump", COMMAND, renderCliffBumpBlock(commits), {
        afterHeader: "[bump]",
    });
}

/** Verify that the Hatsu-managed `[git]` and `[bump]` blocks in `cliff.toml` are in sync. */
export function checkCliffConfig(content: string, commits?: Commits): Problems {
    return [
        ...checkManagedBlock(content, "git", COMMAND, renderCliffGitBlock(commits)),
        ...checkManagedBlock(content, "bump", COMMAND, renderCliffBumpBlock(commits)),
    ];
}
