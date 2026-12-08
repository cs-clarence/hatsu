import type { Problems } from "./problems.ts";
import { parseVersion } from "./version.ts";

export interface AbandonedRelease {
    readonly version: string;
    readonly reason: string;
}

/** Stable SemVer only, unique, and each with a non-empty reason. */
export function ledgerProblems(ledger: readonly AbandonedRelease[]): Problems {
    const problems: Problems = [];
    const seen = new Set<string>();
    for (const entry of ledger) {
        const parsed = parseVersion(entry.version);
        if (!parsed || parsed.preRelease !== null) {
            problems.push(`${entry.version} must be a stable SemVer`);
        }
        if (seen.has(entry.version)) problems.push(`${entry.version} is listed more than once`);
        seen.add(entry.version);
        if (entry.reason.trim().length === 0) {
            problems.push(`${entry.version} needs a reason`);
        }
    }
    return problems;
}
