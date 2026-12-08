import { describe, expect, it } from "vitest";
import { bumpShape } from "./bump-shape.ts";
import { checkBundle, type Bundle } from "./bundle.ts";

const shape = bumpShape({
    role: "driver",
    files: [{ path: "package.json", kind: "manifest" }],
    changelog: { path: "CHANGELOG.md" },
});

const base: Bundle = {
    ref: "refs/heads/release/1.2.3",
    commit: {
        hash: "abc123",
        parents: ["base123"],
        message: "chore(release): v1.2.3",
        files: [
            {
                path: "package.json",
                status: "modified",
                mode: "100644",
                lines: ['    "version": "1.2.3"'],
            },
            { path: "CHANGELOG.md", status: "modified", mode: "100644" },
        ],
    },
};

const expected = { version: "1.2.3", baseSha: "base123", message: /^chore\(release\):/ };

describe("checkBundle", () => {
    it("accepts one commit, exact parent, allowlisted paths, and version-only lines", () => {
        expect(checkBundle(base, shape, expected)).toEqual({ ok: true, problems: [] });
    });

    it("refuses the wrong parent", () => {
        const bundle = { ...base, commit: { ...base.commit, parents: ["other"] } };
        expect(checkBundle(bundle, shape, expected).problems.join(" ")).toContain(
            "does not match base",
        );
    });

    it("refuses a second parent", () => {
        const bundle = { ...base, commit: { ...base.commit, parents: ["base123", "extra"] } };
        expect(checkBundle(bundle, shape, expected).problems.join(" ")).toContain(
            "exactly one parent",
        );
    });

    it("refuses an extra path", () => {
        const bundle = {
            ...base,
            commit: {
                ...base.commit,
                files: [
                    ...base.commit.files,
                    { path: "src/index.ts", status: "modified" as const },
                ],
            },
        };
        expect(checkBundle(bundle, shape, expected).problems.join(" ")).toContain(
            "not an allowed bundle path",
        );
    });

    it("refuses a mode change", () => {
        const bundle = {
            ...base,
            commit: {
                ...base.commit,
                files: [{ ...base.commit.files[0]!, oldMode: "100755", mode: "100644" }],
            },
        };
        expect(checkBundle(bundle, shape, expected).problems.join(" ")).toContain("changes mode");
    });

    it("refuses a non-version line", () => {
        const bundle = {
            ...base,
            commit: {
                ...base.commit,
                files: [
                    {
                        path: "package.json",
                        status: "modified" as const,
                        mode: "100644",
                        lines: ['    "name": "widget"'],
                    },
                ],
            },
        };
        expect(checkBundle(bundle, shape, expected).problems.join(" ")).toContain(
            "outside the version field",
        );
    });

    it("refuses a removed file", () => {
        const bundle = {
            ...base,
            commit: {
                ...base.commit,
                files: [{ path: "package.json", status: "deleted" as const }],
            },
        };
        expect(checkBundle(bundle, shape, expected).problems.join(" ")).toContain("deleted");
    });

    it("allows an added file with the git added-file mode", () => {
        const bundle = {
            ...base,
            commit: {
                ...base.commit,
                files: [
                    base.commit.files[0]!,
                    {
                        path: "CHANGELOG.md",
                        status: "added" as const,
                        mode: "100644",
                        oldMode: "000000",
                    },
                ],
            },
        };
        expect(checkBundle(bundle, shape, expected)).toEqual({ ok: true, problems: [] });
    });

    it("requires lines for a version-only path", () => {
        const bundle = {
            ...base,
            commit: {
                ...base.commit,
                files: [{ path: "package.json", status: "modified" as const }],
            },
        };
        expect(checkBundle(bundle, shape, expected).problems.join(" ")).toContain(
            "must include its changed lines",
        );
    });
});
