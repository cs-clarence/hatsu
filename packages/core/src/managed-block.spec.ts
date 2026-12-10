import { describe, expect, it } from "vitest";
import {
    checkManagedBlock,
    removeManagedBlock,
    renderManagedBlock,
    syncManagedBlock,
} from "./managed-block.ts";

describe("managed-block", () => {
    it("inserts a block inside a TOML table without duplicating the table header", () => {
        const initial = `[changelog]\n\n[git]\ntag_pattern = "^v"\n\n[bump]\ninitial_tag = "v0.1.0"\n`;
        const synced = syncManagedBlock(
            initial,
            "git",
            "hatsu config sync",
            "conventional_commits = true\ncommit_parsers = []",
            { afterHeader: "[git]" },
        );

        expect(synced.match(/^\[git\]$/gm)).toHaveLength(1);
        expect(synced).toContain('tag_pattern = "^v"');
        expect(synced).toContain("# @@hatsu-managed:begin git");
        expect(synced).toContain("[bump]");
        expect(synced.indexOf("# @@hatsu-managed:begin git")).toBeLessThan(
            synced.indexOf("[bump]"),
        );
        expect(
            checkManagedBlock(
                synced,
                "git",
                "hatsu config sync",
                "conventional_commits = true\ncommit_parsers = []",
            ),
        ).toEqual([]);
    });

    it("updates an existing managed block in place", () => {
        const first = syncManagedBlock("", "git", "hatsu config sync", "a = 1", {
            afterHeader: "[git]",
        });
        const second = syncManagedBlock(first, "git", "hatsu config sync", "a = 2", {
            afterHeader: "[git]",
        });

        expect(second).toContain("a = 2");
        expect(second).not.toContain("a = 1");
        expect(checkManagedBlock(second, "git", "hatsu config sync", "a = 2")).toEqual([]);
    });

    it("detects hand edits and config drift", () => {
        const synced = renderManagedBlock("git", "hatsu config sync", "a = 1");
        const tampered = synced.replace("a = 1", "a = 999");

        expect(checkManagedBlock(tampered, "git", "hatsu config sync", "a = 1")[0]).toContain(
            "edited by hand",
        );
        expect(checkManagedBlock(synced, "git", "hatsu config sync", "a = 2")[0]).toContain(
            "out of date",
        );
        expect(checkManagedBlock("", "git", "hatsu config sync", "a = 1")[0]).toContain("missing");
    });

    it("removes only the managed block", () => {
        const initial = "#!/bin/sh\necho custom\n";
        const installed = syncManagedBlock(
            initial,
            "commit-msg",
            "hatsu hooks install",
            'hatsu commit verify "$1"',
        );
        const { content, removed } = removeManagedBlock(installed, "commit-msg");

        expect(removed).toBe(true);
        expect(content).toBe("#!/bin/sh\necho custom\n");
    });
});
