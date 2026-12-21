import { CommitParser } from "conventional-commits-parser";
import type { CommitType, Commits } from "@hatsu-js/schema";
import type { Problems } from "./problems.ts";

export const DEFAULT_IGNORE_PATTERNS: readonly string[] = ["^(Merge |fixup! |squash! |amend! )"];

export const DEFAULT_COMMIT_TYPES: readonly CommitType[] = [
    { type: "feat", group: "Features", bump: "minor", skip: false },
    { type: "fix", group: "Bug Fixes", bump: "patch", skip: false },
    { type: "perf", group: "Performance", bump: "patch", skip: false },
    { type: "revert", group: "Revert", bump: "patch", skip: false },
    { type: "refactor", group: "Refactor", bump: "none", skip: true },
    { type: "docs", group: "Documentation", bump: "none", skip: true },
    { type: "style", group: "Styling", bump: "none", skip: true },
    { type: "test", group: "Testing", bump: "none", skip: true },
    { type: "build", group: "Build", bump: "none", skip: true },
    { type: "ci", group: "CI", bump: "none", skip: true },
    { type: "chore", group: "Miscellaneous Tasks", bump: "none", skip: true },
];

export interface EffectiveCommits {
    readonly maxHeaderLength: number;
    readonly scopes?: readonly string[];
    readonly ignore: readonly string[];
    readonly types: readonly CommitType[];
}

export function effectiveCommits(commits?: Commits): EffectiveCommits {
    return {
        maxHeaderLength: commits?.maxHeaderLength ?? 100,
        scopes: commits?.scopes,
        ignore: commits?.ignore ?? DEFAULT_IGNORE_PATTERNS,
        types: commits?.types ?? DEFAULT_COMMIT_TYPES,
    };
}

const parser = new CommitParser({
    headerPattern: /^([a-z][a-z0-9-]*)(?:\(([a-z0-9._/-]+(?:,\s*[a-z0-9._/-]+)*)\))?(!)?: (.+)$/,
    headerCorrespondence: ["type", "scope", "breaking", "subject"],
});

/** Check a single commit message against the configured commit rules. */
export function commitProblems(message: string, commits?: Commits): Problems {
    const policy = effectiveCommits(commits);
    const header = message.split(/\r?\n/, 1)[0]?.trim() ?? "";
    if (header.length === 0) return ["empty commit message"];

    for (const pattern of policy.ignore) {
        if (new RegExp(pattern).test(header)) return [];
    }

    const problems: Problems = [];
    if (header.length > policy.maxHeaderLength) {
        problems.push(`commit header is longer than ${policy.maxHeaderLength} characters`);
    }

    const parsed = parser.parse(header);
    if (!parsed.type) {
        problems.push(`"${header}" is not a conventional commit`);
        return problems;
    }

    const type = parsed.type;
    const scopes = parsed.scope ? parsed.scope.split(",").map((entry) => entry.trim()) : [];
    const allowedTypes = new Set(policy.types.map((entry) => entry.type));
    if (!allowedTypes.has(type)) {
        problems.push(
            `commit type "${type}" is not allowed (allowed: ${[...allowedTypes].join(", ")})`,
        );
    }

    if (policy.scopes) {
        for (const scope of scopes) {
            if (policy.scopes.includes(scope)) continue;
            problems.push(
                `commit scope "${scope}" is not allowed (allowed: ${policy.scopes.join(", ")})`,
            );
        }
    }

    return problems;
}
