import type { ReleaseConfig, VersionGroup } from "@hatsu-js/schema";
import { isScheduledChannel, registryProblems } from "./channels.ts";
import type { Problems } from "./problems.ts";

function drivers(groups: Record<string, VersionGroup>): string[] {
    return Object.entries(groups)
        .filter(([, group]) => group.role === "driver")
        .map(([name]) => name);
}

function pluginIds(plugins: unknown): string[] {
    if (Array.isArray(plugins)) {
        return plugins.flatMap((entry) => {
            if (typeof entry === "string") return [entry];
            if (entry && typeof entry === "object" && "id" in entry) {
                return [String((entry as { id: unknown }).id)];
            }
            return Object.keys(entry as Record<string, unknown>);
        });
    }
    if (plugins && typeof plugins === "object") return Object.keys(plugins);
    return [];
}

function cycleProblems(groups: Record<string, VersionGroup>): Problems {
    const state = new Map<string, "visiting" | "done">();
    const problems: Problems = [];

    const visit = (name: string, trail: string[]) => {
        if (state.get(name) === "done") return;
        if (state.get(name) === "visiting") {
            problems.push(`after cycles through ${[...trail, name].join(" -> ")}`);
            return;
        }
        state.set(name, "visiting");
        for (const dependency of groups[name]?.after ?? []) {
            if (!groups[dependency]) {
                problems.push(`${name}: after names unknown group ${dependency}`);
                continue;
            }
            visit(dependency, [...trail, name]);
        }
        state.set(name, "done");
    };

    for (const name of Object.keys(groups)) visit(name, []);
    return problems;
}

function dependsOnProblems(groups: Record<string, VersionGroup>): Problems {
    const state = new Map<string, "visiting" | "done">();
    const problems: Problems = [];

    const visit = (name: string, trail: string[]) => {
        if (state.get(name) === "done") return;
        if (state.get(name) === "visiting") {
            problems.push(`dependsOn cycles through ${[...trail, name].join(" -> ")}`);
            return;
        }
        state.set(name, "visiting");
        const group = groups[name];
        const deps = group?.role === "driver" ? (group.dependsOn ?? []) : [];
        for (const dependency of deps) {
            if (dependency === name) {
                problems.push(`${name}: dependsOn must not name itself`);
                continue;
            }
            const target = groups[dependency];
            if (!target || target.role !== "driver") {
                problems.push(`${name}: dependsOn must name a driver (${dependency})`);
                continue;
            }
            visit(dependency, [...trail, name]);
        }
        state.set(name, "done");
    };

    for (const name of Object.keys(groups)) visit(name, []);
    return problems;
}

function posixBasename(value: string): string {
    const trimmed = value.replace(/\/+$/, "");
    if (trimmed.length === 0) return value.length > 0 ? "/" : "";
    return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

function resolveTagTemplate(template: string, groupName: string): string {
    const baseName = posixBasename(groupName);
    return template.replace(/\{\{(group|groupBaseName|channel)\}\}/g, (_match, token) => {
        switch (token) {
            case "group":
                return groupName;
            case "groupBaseName":
                return baseName;
            case "channel":
                return "";
            default:
                return _match;
        }
    });
}

function tagTemplatePattern(resolvedTemplate: string): RegExp {
    const escaped = resolvedTemplate
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\\\{\\\{version\\\}\\\}/g, "\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?")
        .replace(/\\\{\\\{X\\\.Y\\\}\\\}/g, "\\d+\\.\\d+")
        .replace(/\\\{\\\{X\\\}\\\}/g, "\\d+");
    return new RegExp(`^${escaped}$`);
}

function renderProbeTag(resolvedTemplate: string, version: string): string {
    const [major, minor] = version.split(".").slice(0, 2);
    return resolvedTemplate.replace(/\{\{(version|X\.Y|X)\}\}/g, (_match, token) => {
        switch (token) {
            case "version":
                return version;
            case "X.Y":
                return `${major}.${minor}`;
            case "X":
                return String(major);
            default:
                return _match;
        }
    });
}

const PROBE_VERSIONS = ["1.2.3", "1.2.3-rc.1"] as const;

function tagTemplatesOverlap(left: string, right: string): boolean {
    if (left === right) return true;
    const leftPattern = tagTemplatePattern(left);
    const rightPattern = tagTemplatePattern(right);
    return PROBE_VERSIONS.some(
        (version) =>
            leftPattern.test(renderProbeTag(right, version)) ||
            rightPattern.test(renderProbeTag(left, version)),
    );
}

/** Semantic checks for a resolved config; returns every problem rather than the first. */
export function configProblems(config: ReleaseConfig): Problems {
    const problems: Problems = [...registryProblems(config.channels)];
    const groups = config.versioning.groups;
    const driverNames = drivers(groups);

    if (driverNames.length === 0) problems.push("at least one driver group is required");

    const paths = new Map<string, string>();
    const tags: { name: string; resolved: string }[] = [];
    for (const [name, group] of Object.entries(groups)) {
        if (group.role === "follower") {
            if (!group.follows || groups[group.follows]?.role !== "driver") {
                problems.push(`${name}: follows must name a driver`);
            }
            if (group.trigger) problems.push(`${name}: a follower must not declare a trigger`);
            if (group.versionSource) {
                problems.push(`${name}: a follower must not declare a version source`);
            }
            if (group.tag && !group.tag.includes("{{version}}")) {
                problems.push(`${name}: the tag template must contain {{version}}`);
            }
        } else {
            if (!group.versionSource) problems.push(`${name}: a driver needs a version source`);
            if (!group.trigger) problems.push(`${name}: a driver needs a trigger`);
            if (!group.tag) problems.push(`${name}: a driver needs a tag template`);
            else if (!group.tag.includes("{{version}}")) {
                problems.push(`${name}: the tag template must contain {{version}}`);
            }
        }
        if (group.tag && group.tag.includes("{{version}}")) {
            const resolved = resolveTagTemplate(group.tag, name);
            const other = tags.find((entry) => tagTemplatesOverlap(entry.resolved, resolved));
            if (other) problems.push(`${name}: tag ${group.tag} is also owned by ${other.name}`);
            else tags.push({ name, resolved });
        }

        for (const file of group.files) {
            const owner = paths.get(file.path);
            if (owner) problems.push(`${file.path} is owned by both ${owner} and ${name}`);
            else paths.set(file.path, name);
        }

        for (const channel of group.channels ?? []) {
            if (!config.channels.some((row) => row.name === channel)) {
                problems.push(`${name}: unknown channel ${channel}`);
            }
        }
    }
    problems.push(...cycleProblems(groups));
    problems.push(...dependsOnProblems(groups));

    const publishers = config.publish?.publishers ?? [];
    const publisherIds = new Set<string>();
    const orders = new Set<number>();
    for (const publisher of publishers) {
        if (publisherIds.has(publisher.id)) {
            problems.push(`publisher id ${publisher.id} is not unique`);
        }
        publisherIds.add(publisher.id);
        if (publisher.order !== undefined) {
            if (orders.has(publisher.order)) {
                problems.push(`publisher order ${publisher.order} is not unique`);
            }
            orders.add(publisher.order);
        }
    }
    const publishersById = new Map(publishers.map((publisher) => [publisher.id, publisher]));
    for (const channel of config.channels) {
        for (const target of Object.keys(channel.targets)) {
            const publisher = publishersById.get(target);
            if (!publisher) {
                problems.push(
                    `${channel.name}: target ${target} has no configured publisher with that id`,
                );
                continue;
            }
            if (
                isScheduledChannel(channel) &&
                channel.tag !== true &&
                (publisher.adapter === "github-release" ||
                    publisher.adapter === "builtin/github-release")
            ) {
                problems.push(
                    `${channel.name}: tagless scheduled channel cannot target GitHub Release publisher "${target}"; set tag: true on the channel`,
                );
            }
        }
    }

    const checkNames = new Set<string>();
    for (const check of config.tagging?.requiredChecks ?? []) {
        if (checkNames.has(check.name)) {
            problems.push(`required check ${check.name} is listed more than once`);
        }
        checkNames.add(check.name);
    }

    const ids = pluginIds(config.plugins);
    if (new Set(ids).size !== ids.length) problems.push("plugin package ids must be unique");

    const commitTypes = new Set<string>();
    for (const entry of config.commits?.types ?? []) {
        if (commitTypes.has(entry.type)) {
            problems.push(`commit type ${entry.type} is listed more than once`);
        }
        commitTypes.add(entry.type);
    }

    if (config.releasePr?.defaultChannel) {
        const defaultChannelRow = config.channels.find(
            (channel) => channel.name === config.releasePr?.defaultChannel,
        );
        if (!defaultChannelRow) {
            problems.push(
                `releasePr.defaultChannel "${config.releasePr.defaultChannel}" is not a registered channel`,
            );
        } else if (isScheduledChannel(defaultChannelRow)) {
            problems.push(
                `releasePr.defaultChannel "${defaultChannelRow.name}" cannot be a scheduled channel`,
            );
        }
    }

    const channelByName = new Map(config.channels.map((channel) => [channel.name, channel]));
    if (config.ci) {
        for (const channel of config.channels) {
            if (isScheduledChannel(channel) && !config.ci.schedules?.channels?.[channel.name]) {
                problems.push(
                    `scheduled channel "${channel.name}" requires ci.schedules.channels.${channel.name}`,
                );
            }
        }
        for (const name of Object.keys(config.ci.schedules?.channels ?? {})) {
            const channel = channelByName.get(name);
            if (!channel) {
                problems.push(`ci.schedules.channels.${name} is not a registered channel`);
            } else if (!isScheduledChannel(channel)) {
                problems.push(
                    `ci.schedules.channels.${name} targets non-scheduled channel "${name}"`,
                );
            }
        }
        const workflowPathPattern = /^\.github\/workflows\/[^/]+\.ya?ml$/;
        for (const [name, workflowPath] of Object.entries(config.ci.workflows?.scheduled ?? {})) {
            const channel = channelByName.get(name);
            if (!channel) {
                problems.push(`ci.workflows.scheduled.${name} is not a registered channel`);
            } else if (!isScheduledChannel(channel)) {
                problems.push(
                    `ci.workflows.scheduled.${name} targets non-scheduled channel "${name}"`,
                );
            }
            if (!workflowPathPattern.test(workflowPath)) {
                problems.push(
                    `ci.workflows.scheduled.${name} must be a .yml or .yaml path under .github/workflows/`,
                );
            }
        }
        const standardEnvs = new Set([
            config.ci.environments?.releasePr ?? "release-pr",
            config.ci.environments?.tag ?? "release-tag",
            config.ci.environments?.publish ?? "release",
        ]);
        for (const channel of config.channels) {
            if (!isScheduledChannel(channel)) continue;
            const envName =
                config.ci.environments?.publishByChannel?.[channel.name] ??
                `release-${channel.name}`;
            if (standardEnvs.has(envName)) {
                problems.push(
                    `scheduled channel "${channel.name}" publish environment "${envName}" collides with a standard release environment`,
                );
            }
        }
        for (const name of Object.keys(config.ci.environments?.publishByChannel ?? {})) {
            if (!channelByName.has(name)) {
                problems.push(
                    `ci.environments.publishByChannel.${name} is not a registered channel`,
                );
            }
        }
    }

    const branchTemplate = config.releasePr?.branchName;
    if (branchTemplate) {
        if (!branchTemplate.includes("{{version}}")) {
            problems.push("releasePr.branchName must include {{version}}");
        }
        if (
            drivers.length > 1 &&
            !branchTemplate.includes("{{group}}") &&
            !branchTemplate.includes("{{groupBaseName}}")
        ) {
            problems.push(
                "releasePr.branchName must include {{group}} or {{groupBaseName}} when multiple driver groups exist",
            );
        }
    }

    return problems;
}
