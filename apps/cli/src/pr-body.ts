import path from "node:path";
import { publishTargets } from "@hatsu-js/core";
import type { Channel, ReleaseConfig } from "@hatsu-js/schema";

export interface ReleasePrBodyInput {
    readonly config: ReleaseConfig;
    readonly line: string;
    readonly version: string;
    readonly previousVersion?: string;
    readonly tag: string;
    readonly branch: string;
    readonly channel: Channel;
    readonly baseSha: string;
    readonly changedFiles: readonly string[];
    readonly notes?: readonly { readonly label?: string; readonly content: string }[];
}

function formatTargets(version: string, channel: Channel): string {
    const entries = Object.keys(channel.targets).map((publisherId) => {
        const targets = publishTargets(version, channel, publisherId);
        return `\`${publisherId}\`: ${targets.map((t) => `\`${t}\``).join(", ")}`;
    });
    return entries.join(" · ");
}

function resolvePrCompareLinks(content: string, tag: string, branch: string): string {
    const escapedTag = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return content.replace(
        new RegExp(`(/compare/[^\\s)]+\\.\\.)${escapedTag}(?=[\\s)])`, "g"),
        `$1${branch}`,
    );
}

/** Render a Launchpad-style release PR description with summary table, changelog, and files. */
export function renderReleasePrBody(input: ReleasePrBodyInput): string {
    const { config, line, version, previousVersion, tag, branch, channel, baseSha, changedFiles } =
        input;
    const tagWorkflow = path.basename(
        config.ci?.workflows?.tag ?? ".github/workflows/release-tag.yaml",
    );
    const tagEnv = config.ci?.environments?.tag ?? "release-tag";
    const checks = (config.tagging?.requiredChecks ?? []).map((check) => `\`${check.name}\``);
    const checkClause =
        checks.length > 0 ? ` and ${checks.join(", ")} is green on the merge commit` : "";

    const baseNote = previousVersion ? ` (base \`${previousVersion}\`)` : "";
    const versionDisplay = previousVersion
        ? `\`${previousVersion}\` → \`${version}\``
        : `\`${version}\``;
    const targets = formatTargets(version, channel);

    const lines: string[] = [
        `Release **${tag}** (${channel.name} channel), opened by the release PR workflow.`,
        "",
        `Version source: chosen from conventional commits${baseNote}.`,
        "",
        `Merging this pull request does **not** publish anything. After it is merged${checkClause}, \`${tagWorkflow}\` creates the single tag \`${tag}\` on that commit after the \`${tagEnv}\` approval, and starts the release workflow at it; creating the tag by hand is the fallback.`,
        "",
        "| Field | Value |",
        "| --- | --- |",
        `| Line | \`${line}\` |`,
        `| Channel | \`${channel.name}\` |`,
        `| Version | ${versionDisplay} |`,
        `| Tag | \`${tag}\` |`,
        `| Base | \`${baseSha.slice(0, 7)}\` |`,
    ];
    if (targets.length > 0) {
        lines.push(`| Targets | ${targets} |`);
    }

    const nonEmptyNotes = (input.notes ?? [])
        .map((note) => ({
            label: note.label,
            content: resolvePrCompareLinks(note.content.trim(), tag, branch),
        }))
        .filter((note) => note.content.length > 0);

    if (nonEmptyNotes.length > 0) {
        lines.push("", "## Changelog");
        for (const note of nonEmptyNotes) {
            if (nonEmptyNotes.length > 1 && note.label) {
                lines.push("", `### ${note.label}`);
            }
            lines.push(note.content);
        }
    }

    if (changedFiles.length > 0) {
        lines.push(
            "",
            "<details>",
            `<summary>Changed files (${changedFiles.length})</summary>`,
            "",
            ...changedFiles.map((file) => `- \`${file}\``),
            "",
            "</details>",
        );
    }

    lines.push("");
    return lines.join("\n");
}
