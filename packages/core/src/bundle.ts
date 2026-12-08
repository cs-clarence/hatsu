import type { BumpShape } from "./bump-shape.ts";
import type { Problems } from "./problems.ts";

export type BundleFileStatus = "added" | "modified" | "deleted" | "renamed";

export interface BundleFile {
    readonly path: string;
    readonly status: BundleFileStatus;
    readonly mode?: string;
    readonly oldMode?: string;
    /** Changed lines, required when the path has a version-only rule. */
    readonly lines?: readonly string[];
}

export interface BundleCommit {
    readonly hash: string;
    readonly parents: readonly string[];
    readonly message: string;
    readonly files: readonly BundleFile[];
}

export interface Bundle {
    readonly ref: string;
    readonly commit: BundleCommit;
}

export interface BundleExpectation {
    readonly version: string;
    readonly baseSha: string;
    /** Optional first-line message shape, e.g. /^chore\\(release\\):/ */
    readonly message?: RegExp;
}

export interface BundleReport {
    readonly ok: boolean;
    readonly problems: Problems;
}

const ALLOWED_MODES = new Set(["100644", "100755"]);

/**
 * Validate a prepare bundle: one ref/commit, exact parent, message, allowlisted paths,
 * unchanged modes, and version-only diffs. The validator does not check out the bundle.
 */
export function checkBundle(
    bundle: Bundle,
    shape: BumpShape,
    expected: BundleExpectation,
): BundleReport {
    const problems: Problems = [];

    if (bundle.ref.trim().length === 0) problems.push("bundle must contain one ref");
    if (bundle.commit.hash.trim().length === 0) problems.push("bundle commit must have a hash");

    if (bundle.commit.parents.length !== 1) {
        problems.push(
            `bundle commit must have exactly one parent, found ${bundle.commit.parents.length}`,
        );
    } else if (bundle.commit.parents[0] !== expected.baseSha) {
        problems.push(
            `bundle parent ${bundle.commit.parents[0]} does not match base ${expected.baseSha}`,
        );
    }

    if (expected.message && !expected.message.test(bundle.commit.message.split("\n")[0] ?? "")) {
        problems.push("bundle commit message does not match the expected shape");
    }

    if (bundle.commit.files.length === 0) problems.push("bundle must change at least one file");

    for (const file of bundle.commit.files) {
        const allowed = shape.allowedPaths.some((path) => path.test(file.path));
        if (!allowed) problems.push(`${file.path} is not an allowed bundle path`);

        if (file.status === "deleted" || file.status === "renamed") {
            problems.push(
                `${file.path} is ${file.status}; a bump commit may not ${file.status} files`,
            );
            continue;
        }

        if (file.mode && !ALLOWED_MODES.has(file.mode)) {
            problems.push(`${file.path} has unsupported mode ${file.mode}`);
        }
        if (file.mode && file.oldMode && file.status !== "added" && file.mode !== file.oldMode) {
            problems.push(`${file.path} changes mode from ${file.oldMode} to ${file.mode}`);
        }

        const rules = shape.versionOnly.filter((rule) => rule.path.test(file.path));
        if (rules.length === 0) continue;
        if (!file.lines || file.lines.length === 0) {
            problems.push(
                `${file.path} must include its changed lines for version-only validation`,
            );
            continue;
        }
        for (const line of file.lines) {
            if (!rules.some((rule) => rule.line.test(line))) {
                problems.push(
                    `${file.path} changes a line outside the version field: ${line.trim()}`,
                );
            }
        }
    }

    return { ok: problems.length === 0, problems };
}
