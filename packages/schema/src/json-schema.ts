import { z } from "zod";
import { configSchema } from "./config.ts";

const CONFIG_SCHEMA_ID = "https://hatsu.dev/schemas/v1/hatsu.schema.json";

/**
 * The committed JSON Schema is generated, never hand-edited. The drift test in
 * `json-schema.spec.ts` fails when this output differs from the file.
 */
export function generateConfigJsonSchema(): string {
    const generated = z.toJSONSchema(configSchema, {
        target: "draft-2020-12",
        io: "input",
        unrepresentable: "any",
    }) as Record<string, unknown>;

    const schema = {
        $schema: generated.$schema,
        $id: CONFIG_SCHEMA_ID,
        title: "Release configuration",
        description:
            "The resolved release policy. Authored directly as JSON/YAML, or emitted from the repository config.",
        ...generated,
    };

    return `${JSON.stringify(schema, null, 4)}\n`;
}
