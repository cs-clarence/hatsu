import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { generateConfigJsonSchema } from "./json-schema.ts";

const committedPath = fileURLToPath(
    new URL("../../../docs/schemas/hatsu.schema.json", import.meta.url),
);

describe("config JSON schema", () => {
    it("matches the schema generated from zod", () => {
        const committed = JSON.parse(readFileSync(committedPath, "utf8"));
        const generated = JSON.parse(generateConfigJsonSchema());

        expect(committed).toEqual(generated);
    });
});
