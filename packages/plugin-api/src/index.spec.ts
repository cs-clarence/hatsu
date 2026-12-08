import { describe, expect, it } from "vitest";
import { PLUGIN_API_VERSION } from "./index.ts";

describe("plugin api", () => {
    it("exposes the supported api version", () => {
        expect(PLUGIN_API_VERSION).toBe(1);
    });
});
