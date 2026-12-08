import type { VersionGroup } from "@hatsu-js/schema";

export interface BumpShape {
    readonly allowedPaths: readonly RegExp[];
    readonly versionOnly: readonly { path: RegExp; line: RegExp }[];
}

function literalPath(path: string): RegExp {
    return new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
}

const MANIFEST_VERSION_LINE = /^\s*"version"\s*:\s*"[^"]*"\s*,?\s*$/;

/**
 * The paths and lines a legal bump commit may touch, derived from a group's file specs.
 * The adapter writes files; the core owns this contract and the validator consumes it.
 */
export function bumpShape(group: VersionGroup): BumpShape {
    const allowedPaths = group.files.map((file) => literalPath(file.path));
    if (group.changelog) {
        allowedPaths.push(literalPath(group.changelog.path));
        for (const also of group.changelog.also ?? []) allowedPaths.push(literalPath(also));
    }
    const versionOnly: { path: RegExp; line: RegExp }[] = [];

    for (const file of group.files) {
        if (file.kind === "manifest") {
            versionOnly.push({
                path: literalPath(file.path),
                line: MANIFEST_VERSION_LINE,
            });
        } else if (file.kind === "pattern") {
            versionOnly.push({
                path: literalPath(file.path),
                line: new RegExp(file.pattern),
            });
        }
    }

    return { allowedPaths, versionOnly };
}
