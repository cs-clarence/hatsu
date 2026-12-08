import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { generateConfigJsonSchema } from "../src/json-schema.ts";

const outputPath = fileURLToPath(
    new URL("../../../docs/schemas/hatsu.schema.json", import.meta.url),
);

writeFileSync(outputPath, generateConfigJsonSchema());
console.log(`wrote ${outputPath}`);
