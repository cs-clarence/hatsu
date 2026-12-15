import type { Channel, ReleaseKind } from "@hatsu-js/schema";
import { channelProblems, isSnapshotChannel, regressionProblems, releaseKind } from "./channels.ts";
import type { Problems } from "./problems.ts";
import { compareSemver } from "./semver-compare.ts";
import { parseVersion } from "./version.ts";

const TAG_VERSION = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/;
export const SNAPSHOT_TIMESTAMP_PATTERN = /^[1-9][0-9]{13}$/;

export interface SnapshotFacts {
    /** 14-digit UTC timestamp `YYYYMMDDHHmmss` supplied by the caller's Runtime clock. */
    readonly timestamp: string;
    /** Commit SHA being released, supplied by Git. */
    readonly sha?: string;
}

/** Format `<base>-<channel>.<timestamp>` from a snapshot channel's preRelease form. */
export function formatSnapshotVersion(base: string, channel: Channel, timestamp: string): string {
    const form = channel.preRelease ?? `-${channel.name}.{{timestamp}}`;
    return base + form.replace(/\{\{timestamp\}\}$/, timestamp).replace(/T$/, timestamp);
}

/** Compute the next patch base `X.Y.(Z+1)` from a valid SemVer version. */
export function nextPatchBase(current: string): string | null {
    const parsed = parseVersion(current);
    if (!parsed) return null;
    if (parsed.preRelease !== null) {
        return `${parsed.major}.${parsed.minor}.${parsed.patch}`;
    }
    return `${parsed.major}.${parsed.minor}.${parsed.patch + 1n}`;
}

/** The version part of a tag such as `v1.2.3`, `pkg-v1.2.3` or `1.2.3-rc.1`. */
export function versionOfTag(tag: string): string | null {
    return TAG_VERSION.exec(tag)?.[1] ?? null;
}

function versionsOfTags(tags: readonly string[]): string[] {
    return tags.map(versionOfTag).filter((version): version is string => version !== null);
}

/** The next pre-release counter for a base and channel; 0n for a stable channel. */
export function nextCounter(base: string, channel: Channel, tags: readonly string[]): bigint {
    if (channel.preRelease === null) return 0n;
    const prefix = `${base}-${channel.name}.`;
    let highest = 0n;
    for (const version of versionsOfTags(tags)) {
        if (!version.startsWith(prefix)) continue;
        const counter = version.slice(prefix.length);
        if (!/^(0|[1-9][0-9]*)$/.test(counter)) continue;
        const value = BigInt(counter);
        if (value > highest) highest = value;
    }
    return highest + 1n;
}

export interface VersionPlan {
    readonly version: string;
    readonly base: string;
    readonly channel: Channel;
    readonly counter: bigint | null;
    readonly kind: ReleaseKind;
}

export interface PlanVersionInput {
    readonly channel: Channel;
    readonly channels: readonly Channel[];
    readonly tags: readonly string[];
    /** Base X.Y.Z detected by the engine, or null when nothing warrants a bump. */
    readonly detected: string | null;
    /** Full version from an explicit plan; takes precedence over `detected`. */
    readonly explicit?: string | null;
    /** Current version from the line's version source. */
    readonly current: string;
    /** Facts gathered by the caller for `versionScheme: "snapshot"` channels. */
    readonly snapshot?: SnapshotFacts;
}

export function planVersion(input: PlanVersionInput): {
    plan: VersionPlan | null;
    problems: Problems;
} {
    const { channel, channels, tags, detected, explicit, current, snapshot } = input;
    const parsedCurrent = parseVersion(current);
    if (!parsedCurrent) return { plan: null, problems: [`current version ${current} is invalid`] };

    let candidate: string;
    let base: string;
    let counter: bigint | null = null;

    if (explicit) {
        if (!parseVersion(explicit))
            return { plan: null, problems: [`explicit version ${explicit} is invalid`] };
        candidate = explicit;
        base = explicit.split("-")[0]!.split("+")[0]!;
    } else if (isSnapshotChannel(channel)) {
        const resolvedBase =
            detected ?? (channel.skipIfUnchanged === false ? nextPatchBase(current) : null);
        if (!resolvedBase) return { plan: null, problems: [] };
        if (!parseVersion(resolvedBase)) {
            return { plan: null, problems: [`detected base ${resolvedBase} is invalid`] };
        }
        if (!snapshot?.timestamp || !SNAPSHOT_TIMESTAMP_PATTERN.test(snapshot.timestamp)) {
            return {
                plan: null,
                problems: [
                    `snapshot channel ${channel.name} requires a 14-digit UTC timestamp (YYYYMMDDHHmmss)`,
                ],
            };
        }
        base = resolvedBase;
        candidate = formatSnapshotVersion(base, channel, snapshot.timestamp);
    } else if (detected) {
        if (!parseVersion(detected))
            return { plan: null, problems: [`detected base ${detected} is invalid`] };
        base = detected;
        if (channel.preRelease === null) {
            candidate = base;
        } else {
            counter = nextCounter(base, channel, [...tags, current]);
            candidate = base + channel.preRelease.replace("N", counter.toString());
        }
    } else {
        return { plan: null, problems: [] };
    }

    const problems: Problems = [
        ...channelProblems(candidate, channels),
        ...regressionProblems(
            candidate,
            versionsOfTags(tags).map((tag) => `v${tag}`),
            channels,
        ),
    ];
    if (isSnapshotChannel(channel) && parsedCurrent.preRelease !== null) {
        const currentCore = `${parsedCurrent.major}.${parsedCurrent.minor}.${parsedCurrent.patch}`;
        if (compareSemver(base, currentCore) < 0) {
            problems.push(`${candidate} base ${base} is older than current version ${current}`);
        }
    } else if (compareSemver(candidate, current) <= 0) {
        problems.push(`${candidate} is not newer than the current version ${current}`);
    }

    if (problems.length > 0) return { plan: null, problems };
    return {
        plan: { version: candidate, base, channel, counter, kind: releaseKind(base) },
        problems: [],
    };
}

export interface ChangelogRange {
    readonly from: string | null;
    readonly to: string;
}

/** Stable releases cover since the previous stable; pre-releases since the previous tag. */
export function changelogRange(version: string, tags: readonly string[]): ChangelogRange {
    const stable = parseVersion(version)?.preRelease === null;
    const candidates = versionsOfTags(tags)
        .filter((tag) => compareSemver(tag, version) < 0)
        .filter((tag) => !stable || parseVersion(tag)?.preRelease === null)
        .sort(compareSemver);
    return { from: candidates.at(-1) ?? null, to: version };
}
