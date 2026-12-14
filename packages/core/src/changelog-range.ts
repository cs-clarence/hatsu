import type { Channel } from "@hatsu-js/schema";
import { channelOf, isSnapshotChannel } from "./channels.ts";
import { compareSemver } from "./semver-compare.ts";

export interface PlanChangelogRangeInput {
    readonly version: string;
    readonly channel: Channel;
    readonly channels: readonly Channel[];
    readonly tags: readonly string[];
    readonly rollup?: boolean;
}

export interface ChangelogRangePlan {
    readonly from: string | null;
    readonly to: string;
    readonly skipVersions: readonly string[];
}

/**
 * Choose the base version and any lower-ranked pre-release versions to roll up for a changelog.
 *
 * When `rollup` is true (default), `from` is the newest existing tag `< version` whose channel has
 * `rank >= channel.rank`, and every tag strictly newer than `from` (and `< version`) with
 * `rank < channel.rank` is listed in `skipVersions` so the engine rolls them into one section.
 */
export function planChangelogRange(input: PlanChangelogRangeInput): ChangelogRangePlan {
    const rollup = input.rollup ?? true;
    const older = input.tags
        .filter((candidate) => {
            const candidateChannel = channelOf(candidate, input.channels);
            return candidateChannel === null || !isSnapshotChannel(candidateChannel);
        })
        .filter((candidate) => compareSemver(candidate, input.version) < 0)
        .sort((left, right) => compareSemver(left, right));

    if (!rollup) {
        return { from: older.at(-1) ?? null, to: input.version, skipVersions: [] };
    }

    const eligible = older.filter((candidate) => {
        const candidateChannel = channelOf(candidate, input.channels);
        return candidateChannel !== null && candidateChannel.rank >= input.channel.rank;
    });
    const from = eligible.at(-1) ?? null;

    const skipVersions = older.filter((candidate) => {
        if (from !== null && compareSemver(candidate, from) <= 0) return false;
        const candidateChannel = channelOf(candidate, input.channels);
        return candidateChannel === null || candidateChannel.rank < input.channel.rank;
    });

    return { from, to: input.version, skipVersions };
}
