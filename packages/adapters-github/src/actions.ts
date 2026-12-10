import type { CommandRunner } from "@hatsu-js/plugin-api";

export const ACTION_PINS = {
    checkout: "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
    setupBun: "oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6",
    setupNode: "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce",
    uploadArtifact: "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9",
    downloadArtifact: "actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333",
    githubScript: "actions/github-script@3a2844b7e9c422d3c10d287c895573f7108da1b3",
    dockerLogin: "docker/login-action@8aa5831fb8d48d8f76594c7ddde61ae58019f550",
    setupBuildx: "docker/setup-buildx-action@f87e5991a6d7451dcb8d9637bfbc97413f497069",
} as const;

export type ActionPinKey = keyof typeof ACTION_PINS;
export type ActionPins = Record<ActionPinKey, string>;

const FULL_SHA_PIN = /^[^@\s]+@[0-9a-f]{40}$/;

/** Merge user `ci.actions` overrides onto the built-in full-SHA action pins. */
export function resolveActionPins(overrides?: Readonly<Record<string, string>>): ActionPins {
    const pins: ActionPins = { ...ACTION_PINS };
    if (!overrides) return pins;
    for (const [key, value] of Object.entries(overrides)) {
        if (!(key in ACTION_PINS)) {
            throw new Error(
                `unknown ci.actions key "${key}" (allowed: ${Object.keys(ACTION_PINS).join(", ")})`,
            );
        }
        if (!FULL_SHA_PIN.test(value)) {
            throw new Error(
                `ci.actions.${key} must be pinned to a full 40-character SHA: ${value}`,
            );
        }
        pins[key as ActionPinKey] = value;
    }
    return pins;
}

export interface ActionPinUpdate {
    readonly key: ActionPinKey;
    readonly repo: string;
    readonly tag: string;
    readonly current: string;
    readonly latest: string;
    readonly changed: boolean;
}

export interface FetchActionPinsResult {
    readonly pins: ActionPins;
    readonly updates: readonly ActionPinUpdate[];
}

async function ghJson(runner: CommandRunner, endpoint: string): Promise<unknown> {
    const result = await runner.run(
        ["gh", "api", "-H", "Accept: application/vnd.github+json", endpoint],
        { cwd: process.cwd() },
    );
    if (result.code !== 0) {
        throw new Error(`gh api ${endpoint} failed: ${result.stderr.trim()}`);
    }
    return JSON.parse(result.stdout) as unknown;
}

async function resolveTagCommitSha(
    runner: CommandRunner,
    repo: string,
    tag: string,
): Promise<string> {
    const ref = (await ghJson(runner, `repos/${repo}/git/ref/tags/${encodeURIComponent(tag)}`)) as {
        object?: { type?: string; sha?: string };
    };
    const sha = ref.object?.sha;
    if (!sha) throw new Error(`tag ${tag} on ${repo} has no object SHA`);
    if (ref.object?.type === "tag") {
        const annotated = (await ghJson(runner, `repos/${repo}/git/tags/${sha}`)) as {
            object?: { sha?: string };
        };
        if (!annotated.object?.sha) {
            throw new Error(`annotated tag ${tag} on ${repo} has no target commit SHA`);
        }
        return annotated.object.sha;
    }
    return sha;
}

/** Query GitHub for the latest release tag commit SHA of each pinned GitHub Action. */
export async function fetchLatestActionPins(
    runner: CommandRunner,
    overrides?: Readonly<Record<string, string>>,
): Promise<FetchActionPinsResult> {
    const currentPins = resolveActionPins(overrides);
    const nextPins: ActionPins = { ...currentPins };
    const updates: ActionPinUpdate[] = [];

    for (const key of Object.keys(ACTION_PINS) as ActionPinKey[]) {
        const current = currentPins[key];
        const repo = current.split("@")[0]!;
        const release = (await ghJson(runner, `repos/${repo}/releases/latest`)) as {
            tag_name?: string;
        };
        if (!release.tag_name) {
            throw new Error(`latest release on ${repo} has no tag_name`);
        }
        const sha = await resolveTagCommitSha(runner, repo, release.tag_name);
        const latest = `${repo}@${sha}`;
        nextPins[key] = latest;
        updates.push({
            key,
            repo,
            tag: release.tag_name,
            current,
            latest,
            changed: latest !== current,
        });
    }

    return { pins: nextPins, updates };
}
