import { describe, expect, it } from "vitest";
import { renderCommitMsgHookBody } from "./hooks.ts";

describe("renderCommitMsgHookBody", () => {
    it("uses the configured custom command when provided", () => {
        const body = renderCommitMsgHookBody("main", "node apps/cli/src/cli/index.ts");
        expect(body).toContain('HATSU_CMD="node apps/cli/src/cli/index.ts"');
        expect(body).toContain("origin/main..HEAD");
        expect(body).toContain('commit verify \\"$1\\"');
    });

    it("falls back from PATH to node_modules/.bin/hatsu", () => {
        const body = renderCommitMsgHookBody("release");
        expect(body).toContain("command -v hatsu");
        expect(body).toContain("$root/node_modules/.bin/hatsu");
        expect(body).toContain("origin/release..HEAD");
    });
});
