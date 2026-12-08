import { z } from "zod";
import { configSchema } from "./config.ts";

export const lockSchema = z.strictObject({
    schemaVersion: z.literal(1),
    source: z.string().min(1),
    env: z.record(z.string().regex(/^RELEASE_CONFIG_[A-Z0-9_]+$/), z.string()).default({}),
    configHash: z.string().regex(/^sha256-[0-9a-f]{64}$/),
    config: configSchema,
});
export type ConfigLock = z.infer<typeof lockSchema>;
