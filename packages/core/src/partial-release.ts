import type { AbandonedRelease } from "./abandonment.ts";
import type { Problems } from "./problems.ts";

export interface ReleaseCompleteness {
    readonly version: string;
    readonly complete: boolean;
    readonly problems: readonly string[];
}

/**
 * Walk newest-first, skip versions recorded as abandoned, and require the first remaining
 * release to be complete on content. No prior release means nothing to block.
 */
export function completeness(
    releases: readonly ReleaseCompleteness[],
    ledger: readonly AbandonedRelease[],
): Problems {
    const abandoned = new Set(ledger.map((entry) => entry.version));
    const previous = releases.find((release) => !abandoned.has(release.version));
    if (!previous || previous.complete) return [];
    const detail = previous.problems.length > 0 ? `: ${previous.problems.join("; ")}` : "";
    return [`previous release ${previous.version} is incomplete${detail}`];
}
