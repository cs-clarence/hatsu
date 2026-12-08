import { createHash } from "node:crypto";

/**
 * RFC 8785 (JCS) canonical JSON for the config lock.
 * Objects are sorted by UTF-16 code units; `undefined` object values are omitted.
 */
export function canonicalJson(value: unknown): string {
    if (value === null) return "null";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "number") {
        if (!Number.isFinite(value))
            throw new TypeError("canonical JSON cannot encode a non-finite number");
        return JSON.stringify(value);
    }
    if (typeof value === "string") return JSON.stringify(value);
    if (Array.isArray(value)) {
        if (value.some((entry) => entry === undefined)) {
            throw new TypeError("canonical JSON cannot encode undefined array entries");
        }
        return `[${value.map(canonicalJson).join(",")}]`;
    }
    if (typeof value === "object") {
        const entries = Object.entries(value as Record<string, unknown>)
            .filter(([, entry]) => entry !== undefined)
            .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
        return `{${entries
            .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
            .join(",")}}`;
    }
    throw new TypeError(`canonical JSON cannot encode ${typeof value}`);
}

export function sha256Canonical(value: unknown): string {
    return `sha256-${createHash("sha256").update(canonicalJson(value)).digest("hex")}`;
}
