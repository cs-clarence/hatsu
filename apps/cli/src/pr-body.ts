import path from "node:path";
import type { Channel, ReleaseConfig } from "@hatsu-js/schema";

export interface ReleasePrBodyInput {
    readonly config: ReleaseConfig;
    readonly line: string;
    readonly version: string;
    readonly previousVersion?: string;
    readonly tag: string;
    readonly channel: Channel;
    readonly notes?: readonly { readonly label?: string; readonly content: string }[];
}

/** Render a Launchpad-style release PR description with changelog notes. */
export function renderReleasePrBody(input: ReleasePrBodyInput): string {
    const { config, previousVersion, tag, channel } = input;
    const tagWorkflow = path.basename(
        config.ci?.workflows?.tag ?? ".github/workflows/release-tag.yaml",
    );
    const tagEnv = config.ci?.environments?.tag ?? "release-tag";
    const checks = (config.tagging?.requiredChecks ?? []).map((check) => `\`${check.name}\``);
    const checkClause =
        checks.length > 0 ? ` and ${checks.join(", ")} is green on the merge commit` : "";

    const baseNote = previousVersion ? ` (base \`${previousVersion}\`)` : "";

    const lines: string[] = [
        `Release **${tag}** (${channel.name} channel), opened by the release PR workflow.`,
        "",
        `Version source: chosen from conventional commits${baseNote}.`,
        "",
        `Merging this pull request does **not** publish anything. After it is merged${checkClause}, \`${tagWorkflow}\` creates the single tag \`${tag}\` on that commit after the \`${tagEnv}\` approval, and starts the release workflow at it; creating the tag by hand is the fallback.`,
    ];

    const nonEmptyNotes = (input.notes ?? [])
        .map((note) => ({ label: note.label, content: note.content.trim() }))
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

    lines.push("");
    return lines.join("\n");
}
