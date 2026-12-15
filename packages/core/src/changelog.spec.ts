import { describe, expect, it } from "vitest";
import { prependChangelog } from "./changelog.ts";

describe("prependChangelog", () => {
    it("creates a new changelog when none exists", () => {
        const entry = "## [v0.1.0] - 2026-12-15\n\n#### Features\n- initial release";
        expect(prependChangelog(null, entry)).toBe(`${entry}\n`);
        expect(prependChangelog("   \n", entry)).toBe(`${entry}\n`);
    });

    it("prepends before existing release sections when there is no top-level header", () => {
        const existing = "## [v0.4.1] - 2026-12-14\n\n#### Bug Fixes\n- fix old bug\n";
        const entry = "## [v0.5.0] - 2026-12-15\n\n#### Features\n- add new thing\n";

        expect(prependChangelog(existing, entry)).toBe(
            [
                "## [v0.5.0] - 2026-12-15",
                "",
                "#### Features",
                "- add new thing",
                "",
                "## [v0.4.1] - 2026-12-14",
                "",
                "#### Bug Fixes",
                "- fix old bug",
                "",
            ].join("\n"),
        );
    });

    it("preserves a top-level header and preamble before the first release section", () => {
        const existing = [
            "# Changelog",
            "",
            "All notable changes to this project will be documented in this file.",
            "",
            "## [v0.4.1] - 2026-12-14",
            "",
            "- previous fix",
            "",
        ].join("\n");
        const entry = "## [v0.5.0] - 2026-12-15\n\n- new feature";

        expect(prependChangelog(existing, entry)).toBe(
            [
                "# Changelog",
                "",
                "All notable changes to this project will be documented in this file.",
                "",
                "## [v0.5.0] - 2026-12-15",
                "",
                "- new feature",
                "",
                "## [v0.4.1] - 2026-12-14",
                "",
                "- previous fix",
                "",
            ].join("\n"),
        );
    });

    it("appends after a header-only changelog that has no release sections yet", () => {
        const existing = "# Changelog\n\nProject history.\n";
        const entry = "## [v0.1.0] - 2026-12-15\n\n- initial release";

        expect(prependChangelog(existing, entry)).toBe(
            "# Changelog\n\nProject history.\n\n## [v0.1.0] - 2026-12-15\n\n- initial release\n",
        );
    });

    it("does not duplicate a top-level header if both existing and entry include one", () => {
        const existing = "# Changelog\n\n## [v0.4.1] - 2026-12-14\n\n- old\n";
        const entry = "# Changelog\n\n## [v0.5.0] - 2026-12-15\n\n- new\n";

        expect(prependChangelog(existing, entry)).toBe(
            "# Changelog\n\n## [v0.5.0] - 2026-12-15\n\n- new\n\n## [v0.4.1] - 2026-12-14\n\n- old\n",
        );
    });

    it("replaces an existing section for the same version instead of duplicating it", () => {
        const existing = [
            "# Changelog",
            "",
            "## [v0.5.0] - 2026-12-14",
            "",
            "- draft note",
            "",
            "## [v0.4.1] - 2026-12-13",
            "",
            "- older fix",
            "",
        ].join("\n");
        const entry = "## [v0.5.0] - 2026-12-15\n\n- final note";

        expect(prependChangelog(existing, entry)).toBe(
            [
                "# Changelog",
                "",
                "## [v0.5.0] - 2026-12-15",
                "",
                "- final note",
                "",
                "## [v0.4.1] - 2026-12-13",
                "",
                "- older fix",
                "",
            ].join("\n"),
        );
    });

    it("keeps existing content untouched when the new entry is empty", () => {
        const existing = "## [v0.4.1] - 2026-12-14\n\n- old\n";
        expect(prependChangelog(existing, "   \n")).toBe(existing);
    });
});
