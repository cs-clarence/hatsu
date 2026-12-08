import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { BundleEnvelope } from "@hatsu-js/plugin-api";

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseEnvelope(raw: unknown): BundleEnvelope {
    if (!isRecord(raw) || raw.apiVersion !== 1) throw new Error("unsupported envelope");
    for (const key of [
        "configHash",
        "version",
        "line",
        "channel",
        "head",
        "parent",
        "bodySha256",
        "bundleSha256",
    ]) {
        if (typeof raw[key] !== "string" || raw[key].length === 0) {
            throw new Error(`envelope field ${key} is missing`);
        }
    }
    if (!Array.isArray(raw.files) || raw.files.some((file) => typeof file !== "string")) {
        throw new Error("envelope files must be strings");
    }
    return raw as unknown as BundleEnvelope;
}

export async function readEnvelope(file: string): Promise<BundleEnvelope> {
    return parseEnvelope(JSON.parse(await readFile(file, "utf8")));
}

export async function sha256File(file: string): Promise<string> {
    return createHash("sha256")
        .update(await readFile(file))
        .digest("hex");
}
