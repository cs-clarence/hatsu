import type { Channel } from "@hatsu-js/schema";
import type { Problems } from "./problems.ts";
import { compareSemver } from "./semver-compare.ts";
import { parseVersion } from "./version.ts";

export interface TargetResource {
    readonly version?: string;
    readonly digest?: string;
}

export interface TargetState {
    readonly exists: boolean;
    readonly version?: string;
    readonly digest?: string;
    /** Per-resource state for a publisher with several packages or images. */
    readonly resources?: Readonly<Record<string, TargetResource>>;
}

export type PublishAction = "create" | "move" | "skip" | "retry";

export interface PublishPlanEntry {
    readonly target: string;
    readonly action: PublishAction;
}

export interface PlanPublishInput {
    readonly version: string;
    readonly channel: Channel;
    readonly publisherId: string;
    readonly states: Readonly<Record<string, TargetState>>;
}

/** Render `{{version}}`, `{{X}}`, `{{X.Y}}`, and `{{channel}}` in a target template. */
export function renderTarget(template: string, version: string, channel: Channel): string {
    const parsed = parseVersion(version);
    if (!parsed) return template;
    return template
        .replaceAll("{{version}}", version)
        .replaceAll("{{X}}", parsed.major.toString())
        .replaceAll("{{X.Y}}", `${parsed.major}.${parsed.minor}`)
        .replaceAll("{{channel}}", channel.name);
}

/** The registry targets a publisher must apply for one version and channel. */
export function publishTargets(version: string, channel: Channel, publisherId: string): string[] {
    const spec = channel.targets[publisherId];
    if (!spec) return [];
    const targets: string[] = [];
    if (spec.exact !== false) targets.push(version);
    if (typeof spec.tag === "string") targets.push(renderTarget(spec.tag, version, channel));
    for (const tag of spec.tags ?? []) targets.push(renderTarget(tag, version, channel));
    return [...new Set(targets)];
}

/** Forward-only, immutable-exact publish plan over a publisher's current target states. */
export function planPublish(input: PlanPublishInput): {
    plan: PublishPlanEntry[];
    problems: Problems;
} {
    const { version, channel, publisherId, states } = input;
    const targets = publishTargets(version, channel, publisherId);
    if (!channel.targets[publisherId]) {
        return {
            plan: [],
            problems: [`the ${channel.name} channel has no targets for publisher ${publisherId}`],
        };
    }
    if (targets.length === 0) {
        return {
            plan: [],
            problems: [`publisher ${publisherId} has no targets in ${channel.name}`],
        };
    }

    const problems: Problems = [];
    const plan: PublishPlanEntry[] = [];
    for (const target of targets) {
        const state = states[target];
        if (!state) {
            problems.push(`no snapshot for target ${target}`);
            continue;
        }
        if (!state.exists) {
            plan.push({ target, action: "create" });
            continue;
        }
        if (target === version) {
            if (state.version !== version) {
                problems.push(
                    `exact target ${target} already exists at ${state.version ?? "an unknown version"}`,
                );
            } else {
                plan.push({ target, action: "skip" });
            }
            continue;
        }
        const resourceEntries = state.resources ? Object.entries(state.resources) : [];
        if (resourceEntries.length > 0) {
            let needsMove = false;
            let resourceFailed = false;
            for (const [name, resource] of resourceEntries) {
                if (!resource.version) {
                    problems.push(`target ${target} resource ${name} exists without a version`);
                    resourceFailed = true;
                    continue;
                }
                const order = compareSemver(resource.version, version);
                if (order > 0) {
                    problems.push(
                        `target ${target} for ${name} is at ${resource.version}, so moving to ${version} would go backwards`,
                    );
                    resourceFailed = true;
                } else if (order < 0) {
                    needsMove = true;
                }
            }
            if (!resourceFailed) {
                plan.push({ target, action: needsMove ? "move" : "skip" });
            }
            continue;
        }
        if (!state.version) {
            problems.push(`target ${target} exists without a version`);
            continue;
        }
        const order = compareSemver(state.version, version);
        if (order === 0) plan.push({ target, action: "skip" });
        else if (order < 0) plan.push({ target, action: "move" });
        else
            problems.push(
                `target ${target} is at ${state.version}, so moving to ${version} would go backwards`,
            );
    }

    return problems.length > 0 ? { plan: [], problems } : { plan, problems: [] };
}
