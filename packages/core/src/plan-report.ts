export type PlanSkipReason =
    | "channel-excluded"
    | "manual-trigger"
    | "no-commits-since-baseline"
    | "no-matching-changes"
    | "no-releasable-commits";

export interface CommitSummary {
    readonly sha: string;
    readonly subject: string;
}

export interface PlanSkipFacts {
    readonly line: string;
    readonly channel: string;
    readonly reason: PlanSkipReason;
    /** Current version from the line's manifest, when readable. */
    readonly current: string | null;
    /** Latest tag for this release group, or null when the group has never been tagged. */
    readonly latestTag: string | null;
    /** Version extracted from `latestTag`, or null when untagged. */
    readonly latestVersion: string | null;
    /** Baseline ref or SHA used to evaluate changes, or null when none exists. */
    readonly baseRef: string | null;
    /** Number of commits between `baseRef` and `HEAD`, when known. */
    readonly commitsSinceBase: number | null;
    /** Latest commit (`HEAD`) observed during planning, when known. */
    readonly lastCommit: CommitSummary | null;
}

export interface SkippedLinePlan extends PlanSkipFacts {
    /** Human-readable explanation formatted by core. */
    readonly message: string;
}

export interface PlannedLineSummary {
    readonly line: string;
    readonly version: string;
    readonly base: string;
    readonly kind: string;
    readonly channel: string;
    /** Latest existing git tag for this release group, or null when untagged. */
    readonly previousTag?: string | null;
}

export interface PlanReportInput {
    readonly plans: readonly PlannedLineSummary[];
    readonly skipped: readonly SkippedLinePlan[];
    readonly problems: readonly string[];
}

function shortSha(sha: string): string {
    return sha.slice(0, 8);
}

function singleLine(text: string): string {
    return text.split(/\r?\n/, 1)[0]?.trim() ?? "";
}

function reasonHeadline(reason: PlanSkipReason, channel: string): string {
    switch (reason) {
        case "channel-excluded":
            return `channel ${channel} is not enabled for this line`;
        case "manual-trigger":
            return "skipped in auto mode (trigger is manual)";
        case "no-commits-since-baseline":
            return `no new commits on channel ${channel}`;
        case "no-matching-changes":
            return `no changes matching trigger paths on channel ${channel}`;
        case "no-releasable-commits":
            return `no release-triggering commits on channel ${channel}`;
    }
}

function reasonLabel(reason: PlanSkipReason): string {
    switch (reason) {
        case "channel-excluded":
            return "Channel not enabled";
        case "manual-trigger":
            return "Manual trigger";
        case "no-commits-since-baseline":
            return "No new commits";
        case "no-matching-changes":
            return "No matching path changes";
        case "no-releasable-commits":
            return "No releasable commits";
    }
}

/** Format a clear, single-line user message explaining why a release line was skipped. */
export function formatPlanSkipMessage(facts: PlanSkipFacts): string {
    const headline = reasonHeadline(facts.reason, facts.channel);
    const details: string[] = [];

    if (facts.latestTag) {
        details.push(`latest tag ${facts.latestTag}`);
    } else {
        details.push("no prior tag");
    }

    const baseVersion = facts.latestVersion ?? facts.current;
    if (baseVersion) {
        details.push(`base version ${baseVersion}`);
    }
    if (facts.current && facts.latestVersion && facts.current !== facts.latestVersion) {
        details.push(`current version ${facts.current}`);
    }

    const hasDistinctBaseline = Boolean(facts.baseRef && facts.baseRef !== facts.latestTag);
    if (hasDistinctBaseline && facts.baseRef) {
        details.push(`baseline ${shortSha(facts.baseRef)}`);
    }

    if (facts.commitsSinceBase !== null) {
        const noun = facts.commitsSinceBase === 1 ? "commit" : "commits";
        const anchor = hasDistinctBaseline
            ? "baseline"
            : facts.latestTag
              ? "tag"
              : facts.baseRef
                ? "baseline"
                : "history start";
        details.push(`${facts.commitsSinceBase} ${noun} since ${anchor}`);
    }

    if (facts.lastCommit) {
        const subject = singleLine(facts.lastCommit.subject);
        const commitText = subject
            ? `${shortSha(facts.lastCommit.sha)} ${subject}`
            : shortSha(facts.lastCommit.sha);
        details.push(`latest commit ${commitText}`);
    }

    return details.length > 0
        ? `${facts.line}: ${headline} (${details.join("; ")})`
        : `${facts.line}: ${headline}`;
}

/** Attach the core-formatted explanation message to skipped line facts. */
export function skipLinePlan(facts: PlanSkipFacts): SkippedLinePlan {
    return {
        ...facts,
        message: formatPlanSkipMessage(facts),
    };
}

function escapeCell(value: string): string {
    return value.replaceAll("|", "\\|").replace(/\r?\n/g, " ");
}

function codeSpan(value: string): string {
    const escaped = escapeCell(value);
    const runs = escaped.match(/`+/g);
    const maxRun = runs ? Math.max(...runs.map((run) => run.length)) : 0;
    const fence = "`".repeat(maxRun + 1);
    const needsPadding = escaped.startsWith("`") || escaped.endsWith("`");
    return needsPadding ? `${fence} ${escaped} ${fence}` : `${fence}${escaped}${fence}`;
}

function formatBaseCell(entry: SkippedLinePlan): string {
    const parts: string[] = [];
    const baseVersion = entry.latestVersion ?? entry.current;
    if (baseVersion) parts.push(`\`${baseVersion}\``);
    if (entry.latestTag) {
        parts.push(`tag \`${entry.latestTag}\``);
    } else {
        parts.push("no prior tag");
    }
    if (entry.current && entry.latestVersion && entry.current !== entry.latestVersion) {
        parts.push(`manifest \`${entry.current}\``);
    }
    return escapeCell(parts.join(" · "));
}

function formatLastCommitCell(entry: SkippedLinePlan): string {
    const parts: string[] = [];
    if (entry.commitsSinceBase !== null) {
        const noun = entry.commitsSinceBase === 1 ? "commit" : "commits";
        parts.push(`${entry.commitsSinceBase} ${noun}`);
    }
    if (entry.lastCommit) {
        const subject = singleLine(entry.lastCommit.subject);
        parts.push(
            subject
                ? `\`${shortSha(entry.lastCommit.sha)}\` ${subject}`
                : `\`${shortSha(entry.lastCommit.sha)}\``,
        );
    }
    return parts.length > 0 ? escapeCell(parts.join(" · ")) : "—";
}

/** Format a Markdown report suitable for CI step summaries (e.g. GitHub Actions). */
export function formatPlanReport(input: PlanReportInput): string {
    const sections: string[] = [];

    if (input.plans.length > 0) {
        const rows = input.plans.map((plan) => {
            const previousTagCell = plan.previousTag ? codeSpan(plan.previousTag) : "no prior tag";
            return `| ${codeSpan(plan.line)} | ${codeSpan(plan.channel)} | ${codeSpan(plan.version)} | ${codeSpan(plan.base)} | ${previousTagCell} | ${escapeCell(plan.kind)} |`;
        });
        sections.push(
            [
                "### Planned Releases",
                "",
                "| Line | Channel | Version | Target Base | Previous Release Tag | Kind |",
                "| --- | --- | --- | --- | --- | --- |",
                ...rows,
            ].join("\n"),
        );
    }

    if (input.skipped.length > 0) {
        const rows = input.skipped.map(
            (entry) =>
                `| \`${escapeCell(entry.line)}\` | \`${escapeCell(entry.channel)}\` | ${escapeCell(reasonLabel(entry.reason))} | ${formatBaseCell(entry)} | ${formatLastCommitCell(entry)} |`,
        );
        sections.push(
            [
                "### Skipped Lines (No Release PR)",
                "",
                "| Line | Channel | Reason | Base Version / Latest Tag | Commits / Last Commit |",
                "| --- | --- | --- | --- | --- |",
                ...rows,
            ].join("\n"),
        );
    }

    if (input.problems.length > 0) {
        sections.push(
            ["### Plan Problems", "", ...input.problems.map((problem) => `- ${problem}`)].join(
                "\n",
            ),
        );
    }

    if (input.plans.length > 0 || input.skipped.length > 0) {
        const legend: string[] = [];
        if (input.plans.length > 0) {
            legend.push(
                "- **Version**: Planned version to publish (including pre-release counter or snapshot timestamp).",
                "- **Target Base**: Target `X.Y.Z` SemVer core version for the planned release.",
                "- **Previous Release Tag**: Latest existing git tag for the release group (the baseline being bumped from).",
                "- **Kind**: Release classification derived from the target version's components (`major`, `minor`, or `patch`).",
            );
        }
        if (input.skipped.length > 0) {
            legend.push(
                "- **Base Version / Latest Tag**: Existing baseline version and latest tag for a skipped line.",
                "- **Commits / Last Commit**: Commits since the line's baseline and the evaluated `HEAD` commit.",
            );
        }
        sections.push(
            ["<details>", "<summary>Column legend</summary>", "", ...legend, "", "</details>"].join(
                "\n",
            ),
        );
    }

    return sections.join("\n\n");
}
