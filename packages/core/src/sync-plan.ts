export interface ReleasePull {
    readonly id: string;
    readonly branch: string;
    readonly version: string;
    readonly baseSha: string;
}

export interface ReleaseMarker {
    readonly name: string;
    readonly version: string;
    readonly commit?: string;
    readonly pullId?: string;
}

export interface SyncFacts {
    readonly pulls: readonly ReleasePull[];
    readonly markers: readonly ReleaseMarker[];
    readonly tags: readonly string[];
    readonly currentBaseSha: string;
    /** When true, dispatch a new release PR if none is open; defaults to false (reconcile-only). */
    readonly autoOpen?: boolean;
    /** Merged release PR versions that have not been tagged yet. */
    readonly untaggedMergedVersions?: readonly string[];
}

export type SyncActionKind =
    | "dispatch"
    | "close"
    | "delete"
    | "redispatch"
    | "reopen"
    | "restore"
    | "skip"
    | "drop-marker";

export interface SyncAction {
    readonly action: SyncActionKind;
    readonly pullId?: string;
    readonly markerName?: string;
    readonly reason: string;
}

/**
 * Reconcile release PRs with the base branch. A stale PR is closed, its branch deleted, and
 * Phase 1 re-dispatched with a marker; markers make the retry resumable and are dropped once
 * the version is tagged.
 */
export function syncPlan(facts: SyncFacts): SyncAction[] {
    const actions: SyncAction[] = [];

    if (facts.pulls.length === 0 && facts.markers.length === 0) {
        if (!facts.autoOpen) return [];
        if (facts.untaggedMergedVersions && facts.untaggedMergedVersions.length > 0) {
            return [
                {
                    action: "skip",
                    reason: `merged release ${facts.untaggedMergedVersions.join(", ")} is waiting to be tagged`,
                },
            ];
        }
        return [{ action: "dispatch", reason: "no open release PR" }];
    }

    for (const pull of facts.pulls) {
        const marker = facts.markers.find((entry) => entry.version === pull.version);
        if (facts.tags.includes(pull.version)) {
            actions.push({
                action: "skip",
                pullId: pull.id,
                reason: `${pull.version} is already tagged`,
            });
            if (marker) {
                actions.push({
                    action: "drop-marker",
                    markerName: marker.name,
                    reason: `${pull.version} is already tagged`,
                });
            }
            continue;
        }
        if (pull.baseSha === facts.currentBaseSha) {
            actions.push({
                action: "skip",
                pullId: pull.id,
                reason: "release PR is already based on the current base",
            });
            continue;
        }
        const markerName = marker?.name ?? `sync-retry/${pull.version}`;
        actions.push(
            { action: "close", pullId: pull.id, reason: "base branch moved" },
            { action: "delete", pullId: pull.id, reason: "base branch moved" },
            {
                action: "redispatch",
                pullId: pull.id,
                markerName,
                reason: "re-plan the same version on the new base",
            },
        );
    }

    for (const marker of facts.markers) {
        const stillOpen = facts.pulls.some((pull) => pull.version === marker.version);
        if (stillOpen) continue;
        if (facts.tags.includes(marker.version)) {
            actions.push({
                action: "drop-marker",
                markerName: marker.name,
                reason: `${marker.version} is already tagged`,
            });
        } else if (facts.untaggedMergedVersions?.includes(marker.version)) {
            actions.push({
                action: "drop-marker",
                markerName: marker.name,
                reason: `${marker.version} is already merged`,
            });
        } else {
            actions.push({
                action: "redispatch",
                markerName: marker.name,
                reason: "resume an interrupted PR sync",
            });
        }
    }

    return actions;
}
