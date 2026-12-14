// Adapted from launchpad-kit/launchpad (Apache-2.0), from tooling/release-channels.ts.
// Pure channel policy: no I/O and no repository code. The `Channel` type is imported
// type-only, so this module runs with only local files at runtime.
import type { Channel, ReleaseKind } from "@hatsu-js/schema";
import { compareSemver } from "./semver-compare.ts";

export const ALL_KINDS: readonly ReleaseKind[] = ["major", "minor", "patch"];
export const COUNTER = "(?:0|[1-9][0-9]*)";
export const SNAPSHOT_TIMESTAMP = "[1-9][0-9]{13}";

export function isSnapshotChannel(channel: Channel): boolean {
    return channel.versionScheme === "snapshot";
}

export function isScheduledChannel(channel: Channel): boolean {
    return channel.trigger === "schedule";
}

// Patch if Z > 0; minor if Z is 0 and Y > 0; major if the version is X.0.0.
export function releaseKind(version: string): ReleaseKind {
    const [, y, z] = version.split("-")[0]!.split(".");
    if (z !== "0") return "patch";
    return y !== "0" ? "minor" : "major";
}

// The expression a pre-release part must match, from a row's form:
// `-rc.N` gives /^rc\.COUNTER$/, `-nightly.T` or `-nightly.{{timestamp}}` gives /^nightly\.SNAPSHOT_TIMESTAMP$/.
export function preReleasePattern(form: string): RegExp {
    const body = form
        .replace(/^-/, "")
        .replace(/\{\{timestamp\}\}$/, "\u0001")
        .replace(/T$/, "\u0001")
        .replace(/N$/, "\u0000")
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`^${body.replace("\u0000", COUNTER).replace("\u0001", SNAPSHOT_TIMESTAMP)}$`);
}

// The channel a version belongs to: stable without a pre-release part, else the row whose form the
// part matches. Null for an unregistered name, a bare name such as `rc`, or a leading-zero counter.
export function channelOf(version: string, channels: readonly Channel[]): Channel | null {
    const dash = version.indexOf("-");
    if (dash === -1) return channels.find((c) => c.preRelease === null) ?? null;
    const part = version.slice(dash + 1);
    return (
        channels.find((c) => c.preRelease !== null && preReleasePattern(c.preRelease).test(part)) ??
        null
    );
}

// Why a version may not be released at all: an unregistered pre-release, or a channel that does
// not support the kind of release.
export function channelProblems(version: string, channels: readonly Channel[]): string[] {
    const channel = channelOf(version, channels);
    if (!channel) {
        const forms = channels
            .filter((c) => c.preRelease !== null)
            .map((c) => c.preRelease)
            .join(", ");
        return [`${version} is not stable or a registered pre-release (${forms})`];
    }
    const kind = releaseKind(version);
    if (!channel.supports.includes(kind)) {
        return [`the ${channel.name} channel does not support a ${kind} release (${version})`];
    }
    return [];
}

// No regression: for one X.Y.Z a lower-ranked channel cannot follow a higher-ranked one that
// exists, and nothing is released as a pre-release once the stable X.Y.Z exists. `tags` are the
// existing `v<version>` tags; the version itself is ignored, so a re-run passes.
export function regressionProblems(
    version: string,
    tags: readonly string[],
    channels: readonly Channel[],
): string[] {
    const channel = channelOf(version, channels);
    if (!channel) return [];
    const core = version.split("-")[0];
    const problems: string[] = [];
    for (const tag of tags) {
        if (!tag.startsWith("v")) continue;
        const other = tag.slice(1);
        if (other === version || other.split("-")[0] !== core) continue;
        const existing = channelOf(other, channels);
        if (!existing) continue;
        if (isSnapshotChannel(channel)) {
            if (existing.preRelease === null) {
                problems.push(
                    `${tag} (${existing.name}) exists, so ${version} (${channel.name}) would go backwards`,
                );
            } else if (existing.name === channel.name && compareSemver(other, version) > 0) {
                problems.push(
                    `${tag} (${existing.name}) exists, so ${version} (${channel.name}) would go backwards`,
                );
            }
            continue;
        }
        if (isSnapshotChannel(existing)) continue;
        if (existing.rank > channel.rank) {
            problems.push(
                `${tag} (${existing.name}) exists, so ${version} (${channel.name}) would go backwards`,
            );
        }
    }
    return problems;
}

const RESERVED_STABLE_TARGETS = new Set(["latest", "{{X.Y}}", "{{X}}"]);

function snapshotTargetProblems(channel: Channel): string[] {
    const problems: string[] = [];
    for (const [publisherId, spec] of Object.entries(channel.targets)) {
        const floating = [
            ...(typeof spec.tag === "string" ? [spec.tag] : []),
            ...(spec.tags ?? []),
        ];
        for (const target of floating) {
            const rendered = target.replaceAll("{{channel}}", channel.name);
            if (RESERVED_STABLE_TARGETS.has(target) || RESERVED_STABLE_TARGETS.has(rendered)) {
                problems.push(
                    `${channel.name}: snapshot channel target "${target}" on ${publisherId} is reserved for stable`,
                );
            }
        }
    }
    return problems;
}

// What makes a registry valid. A new row is checked the same way.
export function registryProblems(channels: readonly Channel[]): string[] {
    const problems: string[] = [];
    const stable = channels.filter((c) => c.preRelease === null);
    if (stable.length !== 1 || stable[0]!.name !== "stable") {
        problems.push(
            "there must be exactly one stable channel, named stable, without a pre-release form",
        );
    } else if (stable[0]!.trigger !== "tag" || stable[0]!.versionScheme !== "counter") {
        problems.push('the stable channel must use trigger "tag" and versionScheme "counter"');
    }
    const unique = (values: (string | number)[], what: string) => {
        if (new Set(values).size !== values.length) problems.push(`${what} must be unique`);
    };
    unique(
        channels.map((c) => c.name),
        "channel names",
    );
    unique(
        channels.map((c) => c.rank),
        "ranks",
    );
    for (const channel of channels) {
        if (isSnapshotChannel(channel)) {
            const validForms = [`-${channel.name}.T`, `-${channel.name}.{{timestamp}}`];
            if (channel.preRelease === null || !validForms.includes(channel.preRelease)) {
                problems.push(
                    `${channel.name}: snapshot channel pre-release form must be -${channel.name}.{{timestamp}} or -${channel.name}.T`,
                );
            }
            problems.push(...snapshotTargetProblems(channel));
        } else if (channel.preRelease !== null && channel.preRelease !== `-${channel.name}.N`) {
            problems.push(`${channel.name}: the pre-release form must be -${channel.name}.N`);
        }
        if (channel.supports.length === 0) {
            problems.push(`${channel.name}: supports must not be empty`);
        }
    }
    const byRank = [...channels].sort((a, b) => a.rank - b.rank);
    if (stable[0] && byRank.at(-1) !== stable[0]) {
        problems.push("stable must have the highest rank");
    }
    const names = byRank
        .filter((c) => c.preRelease !== null && !isSnapshotChannel(c))
        .map((c) => c.name);
    if (names.some((name, index) => index > 0 && !(names[index - 1]! < name))) {
        problems.push("ranks must follow the SemVer order of the names (alpha < beta < rc)");
    }
    return problems;
}
