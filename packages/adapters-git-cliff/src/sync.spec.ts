import { describe, expect, it } from "vitest";
import { parse as parseToml } from "smol-toml";
import { checkCliffConfig, syncCliffConfig } from "./sync.ts";

describe("cliff.toml sync", () => {
    it("syncs managed [git] and [bump] blocks while preserving user tables", () => {
        const existing = `[changelog]

[git]
tag_pattern = "^v(?P<version>[0-9]+\\\\.[0-9]+\\\\.[0-9]+)$"
sort_commits = "oldest"

[bump]
initial_tag = "v0.1.0"

[hatsu.packages.core]
path = "."
`;
        const commits = {
            maxHeaderLength: 100,
            ignore: ["^Merge "],
            types: [
                { type: "feat", group: "Features", bump: "minor" as const, skip: false },
                { type: "fix", group: "Bug Fixes", bump: "patch" as const, skip: false },
                { type: "security", group: "Security", bump: "minor" as const, skip: false },
                { type: "chore", bump: "none" as const, skip: true },
            ],
        };

        const synced = syncCliffConfig(existing, commits);

        expect(checkCliffConfig(synced, commits)).toEqual([]);
        const parsed = parseToml(synced) as {
            git: {
                tag_pattern: string;
                conventional_commits: boolean;
                protect_breaking_commits: boolean;
                commit_parsers: unknown[];
            };
            bump: {
                initial_tag: string;
                features_always_bump_minor: boolean;
                custom_minor_increment_regex: string;
            };
            hatsu: { packages: { core: { path: string } } };
        };
        expect(parsed.git.tag_pattern).toBe("^v(?P<version>[0-9]+\\.[0-9]+\\.[0-9]+)$");
        expect(parsed.git.conventional_commits).toBe(true);
        expect(parsed.git.protect_breaking_commits).toBe(true);
        expect(parsed.git.commit_parsers).toEqual([
            { message: "^feat", group: "Features" },
            { message: "^fix", group: "Bug Fixes" },
            { message: "^security", group: "Security" },
            { message: "^chore", skip: true },
        ]);
        expect(parsed.bump.initial_tag).toBe("v0.1.0");
        expect(parsed.bump.features_always_bump_minor).toBe(true);
        expect(parsed.bump.custom_minor_increment_regex).toBe("^(security)");
        expect(parsed.hatsu.packages.core.path).toBe(".");
    });

    it("creates [git] and [bump] tables when starting from an empty file", () => {
        const synced = syncCliffConfig("");
        expect(checkCliffConfig(synced)).toEqual([]);
        expect(parseToml(synced)).toHaveProperty("git.commit_parsers");
        expect(parseToml(synced)).toHaveProperty("bump.breaking_always_bump_major", true);
    });

    it("detects hand edits and config drift", () => {
        const synced = syncCliffConfig("");
        const edited = synced.replace("Features", "Shiny Features");
        expect(checkCliffConfig(edited)[0]).toContain("edited by hand");

        const otherCommits = {
            maxHeaderLength: 100,
            ignore: ["^Merge "],
            types: [{ type: "feat", group: "New Things", bump: "minor" as const, skip: false }],
        };
        expect(checkCliffConfig(synced, otherCommits)[0]).toContain("out of date");
    });
});
