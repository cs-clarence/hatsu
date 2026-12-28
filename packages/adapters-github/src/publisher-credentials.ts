import type { CiValueSource, Publisher } from "@hatsu-js/plugin-api";
import { resolvePublisherEnvRef, type ReleaseConfig } from "@hatsu-js/schema";

export interface GitHubEnvBinding {
    readonly env: string;
    readonly expr: string;
}

export interface GitHubRegistryLogin {
    readonly registry: string;
    readonly usernameExpr: string;
    readonly passwordExpr: string;
}

export interface AggregatedPublisherCiRequirements {
    readonly jobEnv: readonly GitHubEnvBinding[];
    readonly stepEnv: readonly GitHubEnvBinding[];
    readonly registryLogins: readonly GitHubRegistryLogin[];
    readonly hasStage: boolean;
    readonly hasSmoke: boolean;
    readonly contentsPermission: "read" | "write";
    readonly expectedSecrets: readonly string[];
}

/** Map a CI-agnostic value source to its GitHub Actions expression (without `${{ }}`). */
export function githubExprForSource(source: CiValueSource): string {
    switch (source.kind) {
        case "secret":
            return `secrets.${source.name}`;
        case "var":
            return `vars.${source.name}`;
        case "ci-actor":
            return "github.actor";
        case "ci-token":
            return "secrets.GITHUB_TOKEN";
    }
}

const RESERVED_WORKFLOW_ENV_KEYS = new Set([
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "VERSION",
    "LINE",
    "ARTIFACTS_DIGEST",
    "CHANNEL",
    "PUBLISH_ENV",
    "REPO",
]);

function collectSecretFromSource(source: CiValueSource, secrets: Set<string>): void {
    if (source.kind === "secret" && source.name !== "GITHUB_TOKEN") {
        secrets.add(source.name);
    }
}

function addBinding(
    scope: "job" | "step",
    jobEnvByName: Map<string, GitHubEnvBinding>,
    stepEnvByName: Map<string, GitHubEnvBinding>,
    seenByEnv: Map<string, GitHubEnvBinding>,
    binding: GitHubEnvBinding,
): void {
    if (RESERVED_WORKFLOW_ENV_KEYS.has(binding.env)) {
        throw new Error(
            `publisher credential binding "${binding.env}" collides with a workflow-owned environment variable`,
        );
    }
    const existing = seenByEnv.get(binding.env);
    if (existing) {
        if (existing.expr !== binding.expr) {
            throw new Error(
                `conflicting credential binding for env "${binding.env}": ` +
                    `${existing.expr} vs ${binding.expr}`,
            );
        }
        if (scope === "job" && stepEnvByName.has(binding.env)) {
            stepEnvByName.delete(binding.env);
            jobEnvByName.set(binding.env, binding);
        }
        return;
    }
    seenByEnv.set(binding.env, binding);
    if (scope === "job") {
        jobEnvByName.set(binding.env, binding);
    } else {
        stepEnvByName.set(binding.env, binding);
    }
}

/**
 * Translate CI-agnostic `Publisher.ciRequirements()` + `Publisher.capabilities` + generic
 * `config.publish.publishers[*].env` into GitHub Actions workflow & environment requirements.
 * Reads `providerOverrides["github-actions"]` as an escape hatch for GitHub-specific settings.
 */
export function aggregatePublisherCiRequirements(
    config: ReleaseConfig,
    publishers: readonly Publisher[] = [],
): AggregatedPublisherCiRequirements {
    const configured = config.publish?.publishers ?? [];
    if (configured.length > 0) {
        const providedIds = new Set(publishers.map((p) => p.id));
        const missing = configured.map((p) => p.id).filter((id) => !providedIds.has(id));
        if (missing.length > 0) {
            throw new Error(
                `missing instantiated Publisher(s) for configured publish.publishers: ${missing.join(", ")}`,
            );
        }
    }

    const jobEnvByName = new Map<string, GitHubEnvBinding>();
    const stepEnvByName = new Map<string, GitHubEnvBinding>();
    const seenByEnv = new Map<string, GitHubEnvBinding>();
    const loginsByRegistry = new Map<string, GitHubRegistryLogin>();
    const secrets = new Set<string>();
    let hasStage = false;
    let hasSmoke = false;
    let contentsPermission: "read" | "write" = "read";

    for (const publisher of publishers) {
        if (publisher.capabilities.stage) hasStage = true;
        if (publisher.capabilities.smoke) hasSmoke = true;

        const reqs = publisher.ciRequirements?.();
        if (!reqs) continue;

        if (reqs.access?.repositoryWrite) {
            contentsPermission = "write";
        }

        const ghOverride = reqs.providerOverrides?.["github-actions"];
        if (ghOverride && typeof ghOverride === "object") {
            const perms = (ghOverride as { permissions?: { contents?: unknown } }).permissions;
            if (perms?.contents === "write") {
                contentsPermission = "write";
            }
        }

        for (const binding of reqs.env ?? []) {
            const mapped: GitHubEnvBinding = {
                env: binding.env,
                expr: githubExprForSource(binding.source),
            };
            addBinding(
                binding.scope === "job" ? "job" : "step",
                jobEnvByName,
                stepEnvByName,
                seenByEnv,
                mapped,
            );
            collectSecretFromSource(binding.source, secrets);
        }

        for (const login of reqs.registryLogins ?? []) {
            const usernameExpr = githubExprForSource(login.username);
            const passwordExpr = githubExprForSource(login.password);
            const existing = loginsByRegistry.get(login.registry);
            if (existing) {
                if (
                    existing.usernameExpr !== usernameExpr ||
                    existing.passwordExpr !== passwordExpr
                ) {
                    throw new Error(
                        `conflicting registry login credentials for "${login.registry}": ` +
                            `(${existing.usernameExpr}, ${existing.passwordExpr}) vs (${usernameExpr}, ${passwordExpr})`,
                    );
                }
            } else {
                loginsByRegistry.set(login.registry, {
                    registry: login.registry,
                    usernameExpr,
                    passwordExpr,
                });
            }
            collectSecretFromSource(login.username, secrets);
            collectSecretFromSource(login.password, secrets);
        }

        for (const name of reqs.expectedSecrets ?? []) {
            if (name !== "GITHUB_TOKEN") secrets.add(name);
        }
    }

    for (const entry of configured) {
        if (!entry.env) continue;
        for (const [envName, ref] of Object.entries(entry.env)) {
            const resolved = resolvePublisherEnvRef(envName, ref);
            const source: CiValueSource = { kind: resolved.source, name: resolved.sourceName };
            addBinding("step", jobEnvByName, stepEnvByName, seenByEnv, {
                env: resolved.env,
                expr: githubExprForSource(source),
            });
            collectSecretFromSource(source, secrets);
        }
    }

    return {
        jobEnv: [...jobEnvByName.values()],
        stepEnv: [...stepEnvByName.values()],
        registryLogins: [...loginsByRegistry.values()],
        hasStage,
        hasSmoke,
        contentsPermission,
        expectedSecrets: [...secrets].sort(),
    };
}
