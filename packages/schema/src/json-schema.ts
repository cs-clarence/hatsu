import { z } from "zod";
import { hatsuConfigSchema } from "./config.ts";

const CONFIG_SCHEMA_ID = "https://hatsu.dev/schemas/v1/hatsu.schema.json";

/**
 * The committed JSON Schema is generated, never hand-edited. The drift test in
 * `json-schema.spec.ts` fails when this output differs from the file.
 */
export function generateConfigJsonSchema(): string {
    const generated = z.toJSONSchema(hatsuConfigSchema, {
        target: "draft-2020-12",
        io: "input",
        unrepresentable: "any",
    }) as Record<string, unknown>;

    const schema = {
        $schema: generated.$schema,
        $id: CONFIG_SCHEMA_ID,
        title: "Hatsu configuration",
        description:
            "The resolved Hatsu policy. Authored directly as JSON/YAML, or emitted from hatsu.config.ts.",
        ...generated,
    };

    return `${JSON.stringify(schema, null, 4)}\n`;
}
