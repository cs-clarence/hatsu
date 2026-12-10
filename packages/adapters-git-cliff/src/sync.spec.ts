import { configSchema, type Commits, type ReleaseConfig } from "@hatsu-js/schema";
import { parse as parseToml } from "smol-toml";
import { describe, expect, it } from "vitest";
import {
    checkCliffConfig,
    deriveCliffTagPattern,
    renderGitHubPrNotesTemplate,
    syncCliffConfig,
} from "./sync.ts";

function makeConfig(commits?: Commits): ReleaseConfig {
    return configSchema.parse({
        repository: { forge: "github", owner: "acme", name: "widget" },
        engine: { adapter: "git-cliff" },
        ...(commits ? { commits } : {}),
        channels: [
            {
                name: "stable",
                rank: 1,
                preRelease: null,
                supports: ["major", "minor", "patch"],
                targets: { npm: { tag: "latest" } },
            },
        ],
        versioning: {
            groups: {
                core: {
                    role: "driver",
                    tag: "v{{version}}",
                    versionSource: "package.json",
                    files: [{ path: "package.json", kind: "manifest" }],
                },
            },
        },
    });
}

describe("cliff.toml sync", () => {
    it("derives tag_pattern from the driver tag template", () => {
        expect(deriveCliffTagPattern(makeConfig())).toBe(
            "^v(?P<version>[0-9]+\\.[0-9]+\\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?)$",
        );
    });

    it("syncs managed [remote.github], [changelog], [git], and [bump] blocks while preserving user tables", () => {
        const existing = `[bump]
initial_tag = "v0.1.0"

[hatsu.packages.core]
path = "."
`;
        const config = makeConfig({
            maxHeaderLength: 100,
            ignore: ["^Merge "],
            types: [
                { type: "feat", group: "Features", bump: "minor", skip: false },
                { type: "fix", group: "Bug Fixes", bump: "patch", skip: false },
                { type: "security", group: "Security", bump: "minor", skip: false },
                { type: "chore", bump: "none", skip: true },
            ],
        });

        const synced = syncCliffConfig(existing, config);

        expect(checkCliffConfig(synced, config)).toEqual([]);
        const parsed = parseToml(synced) as {
            remote: { github: { owner: string; repo: string } };
            changelog: { trim: boolean; body: string };
            git: {
                tag_pattern: string;
                sort_commits: string;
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
        expect(parsed.remote.github).toEqual({ owner: "acme", repo: "widget" });
        expect(parsed.changelog.trim).toBe(true);
        expect(parsed.changelog.body).not.toContain("https://github.com/");
        expect(parsed.changelog.body).not.toContain("commit.remote.username");
        const prTemplate = renderGitHubPrNotesTemplate(config, "release/0.2.0-rc.1");
        expect(prTemplate).toContain("https://github.com/acme/widget/compare/");
        expect(prTemplate).toContain("..release/0.2.0-rc.1");
        expect(prTemplate).toContain("commit.remote.username");
        expect(parsed.git.tag_pattern).toBe(deriveCliffTagPattern(config));
        expect(parsed.git.sort_commits).toBe("oldest");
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

    it("creates all managed tables when starting from an empty file", () => {
        const config = makeConfig();
        const synced = syncCliffConfig("", config);
        expect(checkCliffConfig(synced, config)).toEqual([]);
        expect(parseToml(synced)).toHaveProperty("remote.github.owner", "acme");
        expect(parseToml(synced)).toHaveProperty("git.commit_parsers");
        expect(parseToml(synced)).toHaveProperty("bump.breaking_always_bump_major", true);
    });

    it("detects hand edits and config drift", () => {
        const config = makeConfig();
        const synced = syncCliffConfig("", config);
        const edited = synced.replace("Features", "Shiny Features");
        expect(checkCliffConfig(edited, config)[0]).toContain("edited by hand");

        const other = makeConfig({
            maxHeaderLength: 100,
            ignore: ["^Merge "],
            types: [{ type: "feat", group: "New Things", bump: "minor", skip: false }],
        });
        expect(checkCliffConfig(synced, other)[0]).toContain("out of date");
    });
});
