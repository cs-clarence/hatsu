import type { CommandRunner } from "@hatsu-js/plugin-api";
import type { ReleaseConfig } from "@hatsu-js/schema";

export interface DeploymentPolicySpec {
    readonly name: string;
    readonly type: "branch" | "tag";
}

export interface EnvironmentPlan {
    readonly role: "releasePr" | "tag" | "publish";
    readonly name: string;
    readonly policies: readonly DeploymentPolicySpec[];
    readonly requiresApproval: boolean;
    readonly preventSelfReview: boolean;
    readonly expectedSecrets: readonly string[];
}

export interface PolicyOutcome {
    readonly name: string;
    readonly type: "branch" | "tag";
    readonly status: "created" | "existing" | "would-create";
}

export interface MissingSecret {
    readonly name: string;
    readonly hint: string;
}

export interface EnvironmentOutcome {
    readonly role: "releasePr" | "tag" | "publish";
    readonly name: string;
    readonly status: "created" | "updated" | "would-create";
    readonly policies: readonly PolicyOutcome[];
    readonly reviewers: readonly string[];
    readonly missingSecrets: readonly MissingSecret[];
}

export interface SetupEnvironmentsOptions {
    readonly dryRun?: boolean;
    readonly reviewers?: readonly string[];
    readonly preventSelfReview?: boolean;
}

interface ReviewerIdentity {
    readonly type: "User" | "Team";
    readonly id: number;
    readonly label: string;
}

function tagPatternFromTemplate(template: string): string {
    return template
        .replaceAll("{{version}}", "*")
        .replaceAll("{{X.Y}}", "*")
        .replaceAll("{{X}}", "*")
        .replaceAll("{{group}}", "*")
        .replaceAll("{{groupBaseName}}", "*")
        .replaceAll("{{channel}}", "*")
        .replace(/\*+/g, "*");
}

function hasNpmPublisher(config: ReleaseConfig): boolean {
    return (config.publish?.publishers ?? []).some(
        (publisher) => publisher.adapter === "npm" || publisher.adapter === "builtin/npm",
    );
}

function hasCloudflarePagesPublisher(config: ReleaseConfig): boolean {
    return (config.publish?.publishers ?? []).some(
        (publisher) =>
            publisher.adapter === "cloudflare-pages" ||
            publisher.adapter === "builtin/cloudflare-pages",
    );
}

function publishExpectedSecrets(config: ReleaseConfig): string[] {
    const secrets: string[] = [];
    if (hasNpmPublisher(config)) secrets.push("NPM_TOKEN");
    if (hasCloudflarePagesPublisher(config)) {
        secrets.push("CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID");
    }
    return secrets;
}

/** Derive the three GitHub Actions environments and their branch/tag policies from the lock. */
export function planGitHubEnvironments(config: ReleaseConfig): EnvironmentPlan[] {
    const baseBranch = config.repository.baseBranch;
    const names = {
        releasePr: config.ci?.environments?.releasePr ?? "release-pr",
        tag: config.ci?.environments?.tag ?? "release-tag",
        publish: config.ci?.environments?.publish ?? "release",
    };

    const tagPatterns = new Set<string>();
    for (const group of Object.values(config.versioning.groups)) {
        if (group.role !== "driver") continue;
        const template = group.tag ?? `${config.repository.tagPrefix}{{version}}`;
        tagPatterns.add(tagPatternFromTemplate(template));
    }
    if (tagPatterns.size === 0) tagPatterns.add(`${config.repository.tagPrefix}*`);

    const plans: EnvironmentPlan[] = [
        {
            role: "releasePr",
            name: names.releasePr,
            policies: [{ name: baseBranch, type: "branch" }],
            requiresApproval: false,
            preventSelfReview: false,
            expectedSecrets: [],
        },
        {
            role: "tag",
            name: names.tag,
            policies: [{ name: baseBranch, type: "branch" }],
            requiresApproval: true,
            preventSelfReview: true,
            expectedSecrets: [],
        },
        {
            role: "publish",
            name: names.publish,
            policies: [...tagPatterns].sort().map((name) => ({ name, type: "tag" as const })),
            requiresApproval: true,
            preventSelfReview: true,
            expectedSecrets: publishExpectedSecrets(config),
        },
    ];

    const standardNames = new Set(plans.map((entry) => entry.name));
    const seen = new Set(standardNames);
    for (const channel of config.channels) {
        if (channel.trigger !== "schedule") continue;
        const envName =
            config.ci?.environments?.publishByChannel?.[channel.name] ?? `release-${channel.name}`;
        if (standardNames.has(envName)) {
            throw new Error(
                `scheduled channel "${channel.name}" publish environment "${envName}" collides with a standard release environment`,
            );
        }
        if (seen.has(envName)) continue;
        seen.add(envName);
        plans.push({
            role: "publish",
            name: envName,
            policies: [{ name: baseBranch, type: "branch" }],
            requiresApproval: false,
            preventSelfReview: false,
            expectedSecrets: publishExpectedSecrets(config),
        });
    }

    return plans;
}

async function ghApi(
    runner: CommandRunner,
    endpoint: string,
    extra: readonly string[] = [],
): Promise<{ ok: boolean; status404: boolean; data: unknown; stderr: string }> {
    const result = await runner.run(
        ["gh", "api", "-H", "Accept: application/vnd.github+json", endpoint, ...extra],
        { cwd: process.cwd() },
    );
    if (result.code !== 0) {
        return {
            ok: false,
            status404: /404|Not Found/i.test(result.stderr),
            data: null,
            stderr: result.stderr.trim(),
        };
    }
    const text = result.stdout.trim();
    return {
        ok: true,
        status404: false,
        data: text.length > 0 ? (JSON.parse(text) as unknown) : null,
        stderr: "",
    };
}

async function resolveReviewers(
    runner: CommandRunner,
    owner: string,
    specs: readonly string[],
): Promise<ReviewerIdentity[]> {
    const resolved: ReviewerIdentity[] = [];
    for (const spec of specs) {
        if (spec.startsWith("team:")) {
            const slug = spec.slice("team:".length);
            const res = await ghApi(runner, `orgs/${owner}/teams/${encodeURIComponent(slug)}`);
            if (!res.ok || typeof (res.data as { id?: unknown })?.id !== "number") {
                throw new Error(`cannot resolve team reviewer "${spec}": ${res.stderr}`);
            }
            resolved.push({
                type: "Team",
                id: (res.data as { id: number }).id,
                label: `team:${slug}`,
            });
            continue;
        }
        const login = spec.startsWith("user:") ? spec.slice("user:".length) : spec;
        const res = await ghApi(runner, `users/${encodeURIComponent(login)}`);
        if (!res.ok || typeof (res.data as { id?: unknown })?.id !== "number") {
            throw new Error(`cannot resolve user reviewer "${spec}": ${res.stderr}`);
        }
        resolved.push({
            type: "User",
            id: (res.data as { id: number }).id,
            label: `user:${login}`,
        });
    }
    return resolved;
}

function existingReviewersFrom(data: unknown): ReviewerIdentity[] {
    const rules = (data as { protection_rules?: unknown[] } | null)?.protection_rules;
    if (!Array.isArray(rules)) return [];
    const rule = rules.find(
        (entry) => (entry as { type?: unknown })?.type === "required_reviewers",
    ) as
        | {
              reviewers?: Array<{
                  type?: string;
                  reviewer?: { id?: number; login?: string; slug?: string };
              }>;
          }
        | undefined;
    if (!rule?.reviewers) return [];
    const out: ReviewerIdentity[] = [];
    for (const entry of rule.reviewers) {
        if (
            (entry.type === "User" || entry.type === "Team") &&
            typeof entry.reviewer?.id === "number"
        ) {
            const name =
                entry.type === "Team"
                    ? `team:${entry.reviewer.slug ?? entry.reviewer.id}`
                    : `user:${entry.reviewer.login ?? entry.reviewer.id}`;
            out.push({ type: entry.type, id: entry.reviewer.id, label: name });
        }
    }
    return out;
}

/**
 * Create or update the GitHub Actions environments and deployment policies required by Hatsu's
 * generated workflows. Idempotent: existing environments and policies are preserved and reported.
 */
export async function setupGitHubEnvironments(
    config: ReleaseConfig,
    runner: CommandRunner,
    options: SetupEnvironmentsOptions = {},
): Promise<EnvironmentOutcome[]> {
    const plans = planGitHubEnvironments(config);
    const repo = `${config.repository.owner}/${config.repository.name}`;

    if (options.dryRun) {
        return plans.map((plan) => ({
            role: plan.role,
            name: plan.name,
            status: "would-create",
            policies: plan.policies.map((policy) => ({ ...policy, status: "would-create" })),
            reviewers: plan.requiresApproval ? [...(options.reviewers ?? [])] : [],
            missingSecrets: plan.expectedSecrets.map((name) => ({
                name,
                hint: `gh secret set ${name} --repo ${repo} --env ${plan.name}`,
            })),
        }));
    }

    const requestedReviewers = options.reviewers?.length
        ? await resolveReviewers(runner, config.repository.owner, options.reviewers)
        : undefined;

    const outcomes: EnvironmentOutcome[] = [];
    for (const plan of plans) {
        const encodedName = encodeURIComponent(plan.name);
        const envEndpoint = `repos/${repo}/environments/${encodedName}`;
        const existing = await ghApi(runner, envEndpoint);
        if (!existing.ok && !existing.status404) {
            throw new Error(`cannot read environment "${plan.name}": ${existing.stderr}`);
        }
        const existed = existing.ok;
        const preservedReviewers = existed ? existingReviewersFrom(existing.data) : [];
        const reviewers = plan.requiresApproval ? (requestedReviewers ?? preservedReviewers) : [];

        const putArgs = [
            "-X",
            "PUT",
            "-F",
            "deployment_branch_policy[protected_branches]=false",
            "-F",
            "deployment_branch_policy[custom_branch_policies]=true",
        ];
        if (plan.requiresApproval && reviewers.length > 0) {
            const preventSelf = options.preventSelfReview ?? plan.preventSelfReview;
            putArgs.push("-F", `prevent_self_review=${preventSelf ? "true" : "false"}`);
            for (const reviewer of reviewers) {
                putArgs.push(
                    "-F",
                    `reviewers[][type]=${reviewer.type}`,
                    "-F",
                    `reviewers[][id]=${reviewer.id}`,
                );
            }
        }

        const putRes = await ghApi(runner, envEndpoint, putArgs);
        if (!putRes.ok) {
            throw new Error(`cannot configure environment "${plan.name}": ${putRes.stderr}`);
        }

        const policiesEndpoint = `${envEndpoint}/deployment-branch-policies`;
        const existingPoliciesRes = await ghApi(runner, policiesEndpoint);
        if (!existingPoliciesRes.ok) {
            throw new Error(
                `cannot list deployment policies for "${plan.name}": ${existingPoliciesRes.stderr}`,
            );
        }
        const existingPolicies = Array.isArray(
            (existingPoliciesRes.data as { branch_policies?: unknown[] } | null)?.branch_policies,
        )
            ? (
                  existingPoliciesRes.data as {
                      branch_policies: Array<{ name?: string; type?: string }>;
                  }
              ).branch_policies
            : [];

        const policyOutcomes: PolicyOutcome[] = [];
        for (const policy of plan.policies) {
            const already = existingPolicies.some(
                (entry) => entry.name === policy.name && (entry.type ?? "branch") === policy.type,
            );
            if (already) {
                policyOutcomes.push({ ...policy, status: "existing" });
                continue;
            }
            const postRes = await ghApi(runner, policiesEndpoint, [
                "-X",
                "POST",
                "-f",
                `name=${policy.name}`,
                "-f",
                `type=${policy.type}`,
            ]);
            if (!postRes.ok) {
                throw new Error(
                    `cannot add ${policy.type} policy "${policy.name}" on "${plan.name}": ${postRes.stderr}`,
                );
            }
            policyOutcomes.push({ ...policy, status: "created" });
        }

        const missingSecrets: MissingSecret[] = [];
        if (plan.expectedSecrets.length > 0) {
            const secretsRes = await ghApi(runner, `${envEndpoint}/secrets`);
            const present = new Set<string>(
                secretsRes.ok &&
                    Array.isArray((secretsRes.data as { secrets?: unknown[] } | null)?.secrets)
                    ? (secretsRes.data as { secrets: Array<{ name?: string }> }).secrets
                          .map((entry) => entry.name)
                          .filter((name): name is string => typeof name === "string")
                    : [],
            );
            for (const name of plan.expectedSecrets) {
                if (!present.has(name)) {
                    missingSecrets.push({
                        name,
                        hint: `gh secret set ${name} --repo ${repo} --env ${plan.name}`,
                    });
                }
            }
        }

        outcomes.push({
            role: plan.role,
            name: plan.name,
            status: existed ? "updated" : "created",
            policies: policyOutcomes,
            reviewers: reviewers.map((entry) => entry.label),
            missingSecrets,
        });
    }

    return outcomes;
}
