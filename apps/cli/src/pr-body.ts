import path from "node:path";
import { publishTargets } from "@hatsu-js/core";
import type { Channel, ReleaseConfig } from "@hatsu-js/schema";
import { followerTagNames } from "./github.ts";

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

const MAX_PR_BODY_LENGTH = 65_000;
const CHANGELOG_TRUNCATION_NOTICE =
    "\n\n_Changelog truncated to fit the pull request body size limit. See the full changelog in the changed files._";

function fitChangelog(header: string, changelog: string, footer: string): string {
    const full = `${header}${changelog}${footer}`;
    if (full.length <= MAX_PR_BODY_LENGTH) return full;

    const available =
        MAX_PR_BODY_LENGTH - header.length - footer.length - CHANGELOG_TRUNCATION_NOTICE.length;
    if (available > 0 && changelog.length > 0) {
        const slice = changelog.slice(0, available);
        const lastNewline = slice.lastIndexOf("\n");
        const trimmed = lastNewline > 0 ? slice.slice(0, lastNewline) : slice;
        return `${header}${trimmed}${CHANGELOG_TRUNCATION_NOTICE}${footer}`;
    }

    const fallback = `${header}${footer}`;
    if (fallback.length <= MAX_PR_BODY_LENGTH) return fallback;
    const budget = MAX_PR_BODY_LENGTH - CHANGELOG_TRUNCATION_NOTICE.length;
    return `${fallback.slice(0, Math.max(0, budget))}${CHANGELOG_TRUNCATION_NOTICE}`;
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
    const followerTags = followerTagNames(config, line, version).map((entry) => entry.tag);
    const tagClause =
        followerTags.length > 0
            ? `creates \`${tag}\` (and follower ${followerTags.length === 1 ? "tag" : "tags"} ${followerTags.map((entry) => `\`${entry}\``).join(", ")}) on that commit after the \`${tagEnv}\` approval, and starts the release workflow at \`${tag}\``
            : `creates the single tag \`${tag}\` on that commit after the \`${tagEnv}\` approval, and starts the release workflow at it`;

    const headerLines: string[] = [
        `Release **${tag}** (${channel.name} channel), opened by the release PR workflow.`,
        "",
        `Version source: chosen from conventional commits${baseNote}.`,
        "",
        `Merging this pull request does **not** publish anything. After it is merged${checkClause}, \`${tagWorkflow}\` ${tagClause}; creating the tag by hand is the fallback.`,
        "",
        "| Field | Value |",
        "| --- | --- |",
        `| Line | \`${line}\` |`,
        `| Channel | \`${channel.name}\` |`,
        `| Version | ${versionDisplay} |`,
        `| Tag | \`${tag}\` |`,
        ...(followerTags.length > 0
            ? [`| Follower tags | ${followerTags.map((entry) => `\`${entry}\``).join(", ")} |`]
            : []),
        `| Base | \`${baseSha.slice(0, 7)}\` |`,
    ];
    if (targets.length > 0) {
        headerLines.push(`| Targets | ${targets} |`);
    }

    const nonEmptyNotes = (input.notes ?? [])
        .map((note) => ({
            label: note.label,
            content: resolvePrCompareLinks(note.content.trim(), tag, branch),
        }))
        .filter((note) => note.content.length > 0);

    const changelogLines: string[] = [];
    if (nonEmptyNotes.length > 0) {
        changelogLines.push("", "## Changelog");
        for (const note of nonEmptyNotes) {
            if (nonEmptyNotes.length > 1 && note.label) {
                changelogLines.push("", `### ${note.label}`);
            }
            changelogLines.push(note.content);
        }
    }

    const footerLines: string[] = [];
    if (changedFiles.length > 0) {
        footerLines.push(
            "",
            "<details>",
            `<summary>Changed files (${changedFiles.length})</summary>`,
            "",
            ...changedFiles.map((file) => `- \`${file}\``),
            "",
            "</details>",
        );
    }
    footerLines.push("");

    const header = headerLines.join("\n");
    const changelog = changelogLines.length > 0 ? `\n${changelogLines.join("\n")}` : "";
    const footer = `\n${footerLines.join("\n")}`;
    return fitChangelog(header, changelog, footer);
}
