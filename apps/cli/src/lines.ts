import path from "node:path";
import type { ReleaseConfig, VersionGroup } from "@hatsu-js/schema";

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function versionPattern(template: string, groupName: string): RegExp {
    const baseName = path.posix.basename(groupName);
    const escaped = escapeRegex(template);
    const pattern = escaped.replace(
        /\\\{\\\{(version|X\\\.Y|X|group|groupBaseName|package|channel)\\\}\\\}/g,
        (match, token) => {
            switch (token) {
                case "version":
                    return "(?<version>\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?)";
                case "X\\.Y":
                    return "\\d+\\.\\d+";
                case "X":
                    return "\\d+";
                case "group":
                    return escapeRegex(groupName);
                case "groupBaseName":
                case "package":
                    return escapeRegex(baseName);
                case "channel":
                    return ".*";
                default:
                    return match;
            }
        },
    );
    return new RegExp(`^${pattern}$`);
}

export function lineTags(
    group: VersionGroup,
    tags: readonly string[],
    groupName: string,
): { tag: string; version: string }[] {
    if (!group.tag) return [];
    const pattern = versionPattern(group.tag, groupName);
    return tags.flatMap((tag) => {
        const match = pattern.exec(tag);
        const version = match?.groups?.version;
        return version ? [{ tag, version }] : [];
    });
}

export function driverNames(config: ReleaseConfig): string[] {
    return Object.entries(config.versioning.groups)
        .filter(([, group]) => group.role === "driver")
        .map(([name]) => name);
}

export function groupsForLine(config: ReleaseConfig, line: string): VersionGroup[] | null {
    const driver = config.versioning.groups[line];
    if (!driver || driver.role !== "driver") return null;
    const followers = Object.values(config.versioning.groups).filter(
        (group) => group.role === "follower" && group.follows === line,
    );
    return [driver, ...followers];
}
