import { z } from "zod";
import { envIdentSchema, publisherEnvRefSchema } from "./credentials.ts";

export const releaseKindSchema = z.enum(["major", "minor", "patch"]);
export type ReleaseKind = z.infer<typeof releaseKindSchema>;

export const targetSchema = z
    .object({
        exact: z.boolean().default(true),
        tag: z
            .union([z.string(), z.literal(false), z.null()])
            .transform((value): string | null => (value === false ? null : value))
            .optional(),
        tags: z.array(z.string().min(1)).optional(),
    })
    .catchall(z.unknown());
export type Target = z.infer<typeof targetSchema>;
export type Repository = z.infer<typeof repositorySchema>;
export type Engine = z.infer<typeof engineSchema>;
export type VersionFile = z.infer<typeof versionFileSchema>;
export type Trigger = z.infer<typeof triggerSchema>;
export type VersionGroup = z.infer<typeof versionGroupSchema>;
export type Versioning = z.infer<typeof versioningSchema>;
export type ReleasePr = z.infer<typeof releasePrSchema>;
export type CheckRequirement = z.infer<typeof checkRequirementSchema>;
export type Tagging = z.infer<typeof taggingSchema>;
export type Publisher = z.infer<typeof publisherSchema>;
export type Publish = z.infer<typeof publishSchema>;
export type CommitType = z.infer<typeof commitTypeSchema>;
export type Commits = z.infer<typeof commitsSchema>;
export type PluginReference = z.infer<typeof pluginReferenceSchema>;
export type Plugins = z.infer<typeof pluginsSchema>;
export type Ci = z.infer<typeof ciSchema>;

export const channelSchema = z.strictObject({
    name: z.string().regex(/^[a-z]+$/),
    rank: z.number().int().positive(),
    preRelease: z
        .union([z.string(), z.literal(false), z.null()])
        .optional()
        .transform((value): string | null =>
            value === false || value === undefined ? null : value,
        ),
    supports: z.array(releaseKindSchema).min(1),
    targets: z
        .record(z.string(), targetSchema)
        .refine((targets) => Object.keys(targets).length > 0, "at least one target")
        .meta({ minProperties: 1 }),
    trigger: z.enum(["tag", "schedule"]).default("tag"),
    versionScheme: z.enum(["counter", "snapshot"]).default("counter"),
    tag: z.boolean().optional(),
    skipIfUnchanged: z.boolean().optional(),
});
export type Channel = z.infer<typeof channelSchema>;

export const repositorySchema = z.strictObject({
    forge: z.string().min(1),
    owner: z.string().min(1),
    name: z.string().min(1),
    baseBranch: z.string().min(1).default("main"),
    tagPrefix: z.string().default("v"),
});

export const engineSchema = z.strictObject({
    adapter: z.string().min(1),
    mode: z.enum(["detect-and-render", "full-bump"]).default("detect-and-render"),
    options: z.record(z.string(), z.unknown()).optional(),
});

export const versionFileSchema = z.discriminatedUnion("kind", [
    z.strictObject({
        path: z.string().min(1),
        kind: z.literal("manifest"),
        field: z.string().min(1).optional(),
    }),
    z.strictObject({
        path: z.string().min(1),
        kind: z.literal("lockfile"),
        refresh: z.array(z.string()).min(1),
    }),
    z.strictObject({
        path: z.string().min(1),
        kind: z.literal("pattern"),
        pattern: z.string().min(1),
        replace: z.string().min(1),
    }),
]);

export const triggerSchema = z.discriminatedUnion("from", [
    z.strictObject({
        from: z.literal("paths"),
        include: z.array(z.string()).optional(),
        exclude: z.array(z.string()).optional(),
    }),
    z.strictObject({
        from: z.literal("manual"),
    }),
    z.strictObject({
        from: z.literal("deps"),
        depth: z.enum(["self", "direct", "transitive"]).optional(),
    }),
    z.strictObject({
        from: z.literal("changesets"),
    }),
]);

const versionGroupBase = {
    files: z.array(versionFileSchema).min(1),
    changelog: z
        .strictObject({
            path: z.string().min(1),
            also: z.array(z.string()).optional(),
            scope: z.array(z.string().min(1)).optional(),
            rollup: z.boolean().optional(),
        })
        .optional(),
    check: z.array(z.string()).optional(),
    after: z.array(z.string()).optional(),
    channels: z.array(z.string()).optional(),
};

const driverGroupSchema = z.strictObject({
    ...versionGroupBase,
    role: z.literal("driver"),
    follows: z.never().optional(),
    dependsOn: z.array(z.string().min(1)).optional(),
    versionSource: z.string().min(1).optional(),
    trigger: triggerSchema.optional(),
    tag: z.string().min(1).optional(),
});

const followerGroupSchema = z.strictObject({
    ...versionGroupBase,
    role: z.literal("follower"),
    follows: z.string().min(1),
    dependsOn: z.never().optional(),
    versionSource: z.never().optional(),
    trigger: z.never().optional(),
    tag: z
        .union([z.string().min(1), z.literal(false), z.null()])
        .transform((value) => (value === false ? null : value))
        .optional(),
});

export const versionGroupSchema = z.preprocess(
    (value) => {
        if (value && typeof value === "object" && !Array.isArray(value) && !("role" in value)) {
            return { ...value, role: "follows" in value ? "follower" : "driver" };
        }
        return value;
    },
    z.discriminatedUnion("role", [driverGroupSchema, followerGroupSchema]),
);

export const versioningSchema = z.strictObject({
    groups: z
        .record(z.string(), versionGroupSchema)
        .refine((groups) => Object.keys(groups).length > 0, "at least one group")
        .meta({ minProperties: 1 }),
    internalDependencies: z
        .strictObject({
            range: z.enum(["preserve", "workspace", "caret", "exact"]).default("preserve"),
            cascade: z.enum(["none", "dependents"]).default("none"),
        })
        .optional(),
});

export const releasePrSchema = z.strictObject({
    enabled: z.boolean().default(true),
    defaultChannel: z.string().min(1).optional(),
    branchName: z.string().min(1).optional(),
    commitMessage: z.string().min(1).default("chore(version): v{{version}}"),
    prTitle: z.string().min(1).optional(),
    sync: z
        .strictObject({
            enabled: z.boolean().default(true),
            autoOpen: z.boolean().default(false),
            maxAttempts: z.number().int().positive().default(5),
        })
        .optional(),
});

export const checkRequirementSchema = z.strictObject({
    name: z.string().min(1),
    allowSkipped: z.boolean().default(false),
});

export const taggingSchema = z.strictObject({
    requiredChecks: z.array(checkRequirementSchema).default([]),
    wait: z
        .strictObject({
            mode: z.enum(["poll", "ci-event"]).default("poll"),
            timeoutSeconds: z.number().int().positive().default(3600),
            intervalSeconds: z.number().int().positive().default(30),
        })
        .optional(),
});

export const publisherSchema = z.strictObject({
    id: z.string().min(1),
    adapter: z.string().min(1),
    order: z.number().int().positive().optional(),
    groups: z.array(z.string().min(1)).min(1).optional(),
    build: z.array(z.string().min(1)).min(1).optional(),
    env: z.record(envIdentSchema, publisherEnvRefSchema).optional(),
    options: z.record(z.string(), z.unknown()).optional(),
});

export const publishSchema = z.strictObject({
    enabled: z.boolean().default(false),
    artifacts: z
        .strictObject({
            store: z.string().min(1).default("ci"),
            dir: z.string().min(1).optional(),
        })
        .optional(),
    checks: z
        .strictObject({
            previousRelease: z.boolean().default(true),
            since: z.string().min(1).optional(),
            abandonmentFile: z.string().min(1).optional(),
            retryWindowHours: z.number().int().positive().default(48),
        })
        .optional(),
    verify: z.array(z.array(z.string().min(1)).min(1)).optional(),
    after: z.array(z.array(z.string().min(1)).min(1)).optional(),
    publishers: z.array(publisherSchema).optional(),
});

export const pluginOptionsSchema = z.record(z.string(), z.unknown());

export const pluginReferenceSchema = z.union([
    z.string().min(1),
    z.strictObject({
        id: z.string().min(1),
        options: pluginOptionsSchema.optional(),
    }),
    z.record(z.string().min(1), pluginOptionsSchema),
]);

export const pluginsSchema = z
    .union([z.array(pluginReferenceSchema), z.record(z.string().min(1), pluginOptionsSchema)])
    .default([]);

const SETUP_ACTION_REF_PATTERN = /^(?:\.\/[^\s]+|[^@\s]+@[0-9a-f]{40})$/;

export const ciSetupStepSchema = z.strictObject({
    name: z
        .string()
        .min(1)
        .refine(
            (value) => !value.includes("${{") && !/[\r\n]/.test(value),
            "name must be a single line without GitHub Actions expressions",
        )
        .optional(),
    uses: z
        .string()
        .regex(
            SETUP_ACTION_REF_PATTERN,
            "uses must be a local action path (./...) or an action pinned to a 40-character commit SHA",
        )
        .refine(
            (value) => !value.split("/").includes("..") && !value.includes("${{"),
            "uses must not contain path traversal or GitHub Actions expressions",
        ),
    with: z
        .record(
            z
                .string()
                .regex(
                    /^[A-Za-z0-9_.-]+$/,
                    "with keys must contain only letters, digits, dots, underscores, or hyphens",
                ),
            z
                .union([z.string(), z.number(), z.boolean()])
                .refine(
                    (value) => typeof value !== "string" || !value.includes("${{"),
                    "with values must not contain GitHub Actions expressions",
                ),
        )
        .optional(),
    jobs: z
        .array(z.enum(["prepare", "build"]))
        .min(1)
        .optional(),
});
export type CiSetupStep = z.infer<typeof ciSetupStepSchema>;

export const ciSchema = z.strictObject({
    adapter: z.string().min(1),
    node: z.string().min(1).optional(),
    pin: z.enum(["sha", "tag"]).default("sha"),
    cli: z
        .strictObject({
            source: z.enum(["github-release", "npm"]).default("github-release"),
            version: z.string().min(1),
            integrity: z
                .string()
                .regex(/^sha(256|512)-[A-Za-z0-9+/]+={0,2}$/)
                .optional(),
            url: z.string().url().optional(),
            package: z.string().min(1).optional(),
        })
        .refine(
            (cli) => cli.source === "npm" || typeof cli.integrity === "string",
            "ci.cli.integrity is required when ci.cli.source is github-release",
        )
        .optional(),
    schedules: z
        .strictObject({
            releasePrSync: z.string().min(1).optional(),
            tagReconcile: z.string().min(1).optional(),
            channels: z.record(z.string().min(1), z.string().min(1)).optional(),
        })
        .optional(),
    workflows: z
        .strictObject({
            releasePr: z.string().min(1),
            sync: z.string().min(1),
            tag: z.string().min(1),
            publish: z.string().min(1),
            commits: z.string().min(1).optional(),
            scheduled: z.record(z.string().min(1), z.string().min(1)).optional(),
        })
        .optional(),
    environments: z
        .strictObject({
            releasePr: z.string().min(1),
            tag: z.string().min(1),
            publish: z.string().min(1),
            publishByChannel: z.record(z.string().min(1), z.string().min(1)).optional(),
        })
        .optional(),
    tools: z
        .strictObject({
            gitCliff: z.string().min(1).optional(),
            cargoBinstall: z.string().min(1).optional(),
        })
        .optional(),
    setup: z.array(ciSetupStepSchema).optional(),
    actions: z.record(z.string().min(1), z.string().regex(/^[^@\s]+@[0-9a-f]{40}$/)).optional(),
    options: z.record(z.string(), z.unknown()).optional(),
});

export const commitTypeSchema = z.strictObject({
    type: z.string().regex(/^[a-z][a-z0-9-]*$/),
    group: z.string().min(1).optional(),
    bump: z.enum(["major", "minor", "patch", "none"]).default("none"),
    skip: z.boolean().default(false),
});

export const commitsSchema = z.strictObject({
    maxHeaderLength: z.number().int().positive().default(100),
    scopes: z.array(z.string().min(1)).optional(),
    ignore: z.array(z.string().min(1)).default(["^(Merge |fixup! |squash! |amend! )"]),
    types: z.array(commitTypeSchema).min(1).optional(),
    ci: z
        .strictObject({
            enabled: z.boolean().default(true),
            checkPrTitle: z.boolean().default(true),
            checkCommits: z.boolean().default(true),
        })
        .optional(),
});

export const configSchema = z.strictObject({
    schemaVersion: z.literal(1).default(1),
    repository: repositorySchema,
    engine: engineSchema,
    commits: commitsSchema.optional(),
    channels: z.array(channelSchema).min(1),
    versioning: versioningSchema,
    plugins: pluginsSchema,
    releasePr: releasePrSchema.optional(),
    tagging: taggingSchema.optional(),
    publish: publishSchema.optional(),
    ci: ciSchema.optional(),
});
export type ReleaseConfig = z.infer<typeof configSchema>;
