export type CheckStatus = "queued" | "in_progress" | "completed";
export type CheckConclusion =
    | "success"
    | "failure"
    | "cancelled"
    | "skipped"
    | "neutral"
    | "timed_out"
    | "action_required"
    | "stale"
    | null;

export interface CheckRun {
    readonly name: string;
    readonly app?: string;
    readonly status: CheckStatus;
    readonly conclusion: CheckConclusion;
    readonly completedAt?: string;
}

export interface RequiredCheck {
    readonly name: string;
    readonly allowSkipped?: boolean;
}

export type CiVerdict = "passed" | "pending" | "failed";

function latestCompleted(runs: readonly CheckRun[]): CheckRun | null {
    let latest: CheckRun | null = null;
    for (const run of runs) {
        if (run.status !== "completed") continue;
        if (!latest) {
            latest = run;
            continue;
        }
        if ((run.completedAt ?? "") >= (latest.completedAt ?? "")) latest = run;
    }
    return latest;
}

/**
 * A required check passes only on `success` (or `skipped`/`neutral` when allowed).
 * Any pending run keeps the check pending; absent is pending until the caller times out.
 */
export function ciVerdict(
    runs: readonly CheckRun[],
    required: readonly RequiredCheck[],
): CiVerdict {
    let pending = false;
    for (const requirement of required) {
        const matching = runs.filter((run) => run.name === requirement.name);
        if (matching.length === 0) {
            pending = true;
            continue;
        }
        if (matching.some((run) => run.status !== "completed")) {
            pending = true;
            continue;
        }
        const latest = latestCompleted(matching);
        if (!latest) {
            pending = true;
            continue;
        }
        if (latest.conclusion === "success") continue;
        if (
            requirement.allowSkipped === true &&
            (latest.conclusion === "skipped" || latest.conclusion === "neutral")
        ) {
            continue;
        }
        return "failed";
    }
    return pending ? "pending" : "passed";
}
