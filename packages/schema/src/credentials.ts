import { z } from "zod";

export const ENV_IDENT_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const envIdentSchema = z
    .string()
    .regex(ENV_IDENT_PATTERN, "must be a valid identifier (letters, digits, underscores)");

/**
 * Reference to a CI secret or variable, optionally mapped to a different runtime env var name.
 * - `"NAME"` or `{ secret: "NAME" }`: maps `${{ secrets.NAME }}` to runtime env `NAME` (or the publisher's default env var).
 * - `{ secret: "SECRET_NAME", env: "ENV_NAME" }`: maps `${{ secrets.SECRET_NAME }}` to runtime env `ENV_NAME`.
 * - `{ var: "VAR_NAME", env?: "ENV_NAME" }`: maps `${{ vars.VAR_NAME }}` to runtime env `ENV_NAME ?? VAR_NAME`.
 * - `{ env: "NAME" }`: maps `${{ vars.NAME }}` to runtime env `NAME`.
 */
export type CredentialRef =
    | string
    | { readonly secret: string; readonly env?: string; readonly var?: never }
    | { readonly var: string; readonly env?: string; readonly secret?: never }
    | { readonly env: string; readonly secret?: never; readonly var?: never };

export interface ResolvedCredential {
    /** Environment variable name read at runtime (or target name). */
    readonly env: string;
    /** CI source kind (`"secret"` -> `${{ secrets.<name> }}`, `"var"` -> `${{ vars.<name> }}`). */
    readonly source: "secret" | "var";
    /** Name of the secret or variable in CI. */
    readonly sourceName: string;
}

/**
 * Schema for publisher-level `env: { RUNTIME_VAR: ref }` entries where the object key is the
 * runtime environment variable name and the value selects the CI secret or variable source.
 */
export const publisherEnvRefSchema = z.union([
    envIdentSchema,
    z.strictObject({ secret: envIdentSchema }),
    z.strictObject({ var: envIdentSchema }),
    z.strictObject({ env: envIdentSchema }),
]);

export type PublisherEnvRef = z.infer<typeof publisherEnvRefSchema>;

const CREDENTIAL_REF_KEYS = new Set(["secret", "var", "env"]);

export function isValidEnvIdent(value: unknown): value is string {
    return typeof value === "string" && ENV_IDENT_PATTERN.test(value);
}

/**
 * Validate and resolve a `CredentialRef` against a default binding.
 * When `fixedDefaultEnv` is provided (e.g. `"NODE_AUTH_TOKEN"` for npm), shorthand `"NAME"` or
 * `{ secret: "NAME" }` / `{ var: "NAME" }` keeps `fixedDefaultEnv` as the runtime env var unless
 * `env` is explicitly specified.
 */
export function parseCredentialRef(
    raw: unknown,
    fieldPath: string,
    fallback: ResolvedCredential,
    problems: string[],
    options?: { readonly fixedDefaultEnv?: string },
): { readonly ref?: CredentialRef; readonly resolved: ResolvedCredential } {
    if (raw === undefined) return { resolved: fallback };
    if (typeof raw === "string") {
        if (!isValidEnvIdent(raw)) {
            problems.push(`${fieldPath} must be a valid identifier (letters, digits, underscores)`);
            return { resolved: fallback };
        }
        return {
            ref: raw,
            resolved: {
                env: options?.fixedDefaultEnv ?? raw,
                source: "secret",
                sourceName: raw,
            },
        };
    }
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        problems.push(`${fieldPath} must be a string or an object with secret, var, or env`);
        return { resolved: fallback };
    }
    const obj = raw as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
        if (!CREDENTIAL_REF_KEYS.has(key)) {
            problems.push(`unknown option "${key}" in ${fieldPath}`);
        }
    }
    const hasSecret = obj.secret !== undefined;
    const hasVar = obj.var !== undefined;
    const hasEnv = obj.env !== undefined;

    if (hasSecret && hasVar) {
        problems.push(`${fieldPath} cannot set both secret and var`);
        return { resolved: fallback };
    }
    if (!hasSecret && !hasVar && !hasEnv) {
        problems.push(`${fieldPath} must specify secret, var, or env`);
        return { resolved: fallback };
    }
    if (hasSecret && !isValidEnvIdent(obj.secret)) {
        problems.push(
            `${fieldPath}.secret must be a valid identifier (letters, digits, underscores)`,
        );
    }
    if (hasVar && !isValidEnvIdent(obj.var)) {
        problems.push(`${fieldPath}.var must be a valid identifier (letters, digits, underscores)`);
    }
    if (hasEnv && !isValidEnvIdent(obj.env)) {
        problems.push(`${fieldPath}.env must be a valid identifier (letters, digits, underscores)`);
    }

    if (hasSecret && isValidEnvIdent(obj.secret)) {
        const envName =
            hasEnv && isValidEnvIdent(obj.env) ? obj.env : (options?.fixedDefaultEnv ?? obj.secret);
        return {
            ref: {
                secret: obj.secret,
                ...(hasEnv && isValidEnvIdent(obj.env) ? { env: obj.env } : {}),
            },
            resolved: { env: envName, source: "secret", sourceName: obj.secret },
        };
    }
    if (hasVar && isValidEnvIdent(obj.var)) {
        const envName =
            hasEnv && isValidEnvIdent(obj.env) ? obj.env : (options?.fixedDefaultEnv ?? obj.var);
        return {
            ref: {
                var: obj.var,
                ...(hasEnv && isValidEnvIdent(obj.env) ? { env: obj.env } : {}),
            },
            resolved: { env: envName, source: "var", sourceName: obj.var },
        };
    }
    if (hasEnv && isValidEnvIdent(obj.env)) {
        return {
            ref: { env: obj.env },
            resolved: { env: obj.env, source: "var", sourceName: obj.env },
        };
    }
    return { resolved: fallback };
}

/** Resolve a `publisher.env[envName]` entry into a `ResolvedCredential`. */
export function resolvePublisherEnvRef(envName: string, ref: PublisherEnvRef): ResolvedCredential {
    if (typeof ref === "string") {
        return { env: envName, source: "secret", sourceName: ref };
    }
    if ("secret" in ref) {
        return { env: envName, source: "secret", sourceName: ref.secret };
    }
    if ("var" in ref) {
        return { env: envName, source: "var", sourceName: ref.var };
    }
    return { env: envName, source: "var", sourceName: ref.env };
}
