import type { ReleaseConfig, VersionGroup } from "@hatsu-js/schema";

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function versionPattern(template: string, groupName?: string): RegExp {
    const baseName = groupName ? (groupName.split("/").at(-1) ?? groupName) : undefined;
    const escaped = escapeRegex(template)
        .replaceAll("\\{\\{version\\}\\}", "(?<version>\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?)")
        .replaceAll("\\{\\{X.Y\\}\\}", "\\d+\\.\\d+")
        .replaceAll("\\{\\{X\\}\\}", "\\d+")
        .replaceAll("\\{\\{group\\}\\}", groupName ? escapeRegex(groupName) : ".*")
        .replaceAll("\\{\\{groupBaseName\\}\\}", baseName ? escapeRegex(baseName) : ".*")
        .replaceAll("\\{\\{package\\}\\}", baseName ? escapeRegex(baseName) : ".*")
        .replaceAll("\\{\\{channel\\}\\}", ".*");
    return new RegExp(`^${escaped}$`);
}

export function lineTags(
    group: VersionGroup,
    tags: readonly string[],
    groupName?: string,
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
