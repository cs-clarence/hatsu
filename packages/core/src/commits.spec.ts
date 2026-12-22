import { describe, expect, it } from "vitest";
import { commitProblems, DEFAULT_COMMIT_TYPES, effectiveCommits } from "./commits.ts";

describe("commitProblems", () => {
    it("accepts standard conventional commits", () => {
        expect(commitProblems("feat: add commit verification")).toEqual([]);
        expect(commitProblems("fix(cli): handle empty header")).toEqual([]);
        expect(commitProblems("feat(core)!: breaking change")).toEqual([]);
    });

    it("skips merge and fixup commits by default", () => {
        expect(commitProblems("Merge branch 'main' into feat/x")).toEqual([]);
        expect(commitProblems("fixup! feat: something")).toEqual([]);
        expect(commitProblems("squash! fix: typo")).toEqual([]);
    });

    it("rejects empty, overly long, or non-conventional headers", () => {
        expect(commitProblems("")).toEqual(["empty commit message"]);
        expect(commitProblems("update readme")).toEqual([
            '"update readme" is not a conventional commit',
        ]);
        expect(commitProblems(`feat: ${"a".repeat(100)}`)).toContain(
            "commit header is longer than 100 characters",
        );
    });

    it("enforces custom commit types and optional scope allowlists", () => {
        const commits = {
            maxHeaderLength: 72,
            scopes: ["cli", "core"],
            ignore: ["^Merge "],
            types: [
                { type: "feat", group: "Features", bump: "minor" as const, skip: false },
                { type: "security", group: "Security", bump: "patch" as const, skip: false },
            ],
        };

        expect(commitProblems("security(core): patch cve", commits)).toEqual([]);
        expect(commitProblems("chore: bump", commits)[0]).toContain(
            'commit type "chore" is not allowed',
        );
        expect(commitProblems("feat(other): nope", commits)[0]).toContain(
            'commit scope "other" is not allowed',
        );
        expect(commitProblems("feat: no scope is still allowed", commits)).toEqual([]);
        expect(commitProblems("feat(cli,core): both allowed", commits)).toEqual([]);
        expect(commitProblems("feat(cli, other): one bad", commits)[0]).toContain(
            'commit scope "other" is not allowed',
        );
    });

    it("does not treat a custom gpg type as a signature line", () => {
        const commits = {
            maxHeaderLength: 100,
            ignore: [],
            types: [{ type: "gpg", group: "Signing", bump: "none" as const, skip: true }],
        };
        expect(commitProblems("gpg: sign key", commits)).toEqual([]);
    });

    it("uses default types when none are specified", () => {
        expect(effectiveCommits().types).toEqual(DEFAULT_COMMIT_TYPES);
    });
});
