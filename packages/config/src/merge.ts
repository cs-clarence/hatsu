import type { ReleaseConfig } from "@hatsu-js/schema";

export type DeepPartial<T> = T extends readonly (infer U)[]
    ? Array<DeepPartial<U>>
    : T extends object
      ? { [K in keyof T]?: DeepPartial<T[K]> }
      : T;

export type ConfigPartial = DeepPartial<ReleaseConfig>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergeInto(target: Record<string, unknown>, source: Record<string, unknown>): void {
    for (const [key, value] of Object.entries(source)) {
        if (value === undefined) continue;
        const current = target[key];
        if (isPlainObject(current) && isPlainObject(value)) {
            mergeInto(current, value);
        } else {
            target[key] = value;
        }
    }
}

/** Deep-merge partial configs left to right; objects merge, arrays replace, `undefined` is skipped. */
export function mergeConfig(...partials: ConfigPartial[]): ConfigPartial {
    const result: Record<string, unknown> = {};
    for (const partial of partials) {
        if (isPlainObject(partial)) mergeInto(result, partial);
    }
    return result as ConfigPartial;
}

/** Authoring helper: compose presets and overrides without executing them. */
export function defineConfig(...partials: ConfigPartial[]): ConfigPartial {
    return mergeConfig(...partials);
}
