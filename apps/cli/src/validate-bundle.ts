import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import { checkBundle, bumpShape, type BumpShape } from "@hatsu-js/core";
import { BundleInspector } from "@hatsu-js/adapters-git";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import type { BundleEnvelope } from "@hatsu-js/plugin-api";
import type { VersionGroup } from "@hatsu-js/schema";
import type { Command } from "@commander-js/extra-typings";

export interface ValidateBundleOptions {
    readonly bundle: string;
    readonly envelope: string;
    readonly body?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readEnvelope(raw: unknown): BundleEnvelope {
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

async function sha256(file: string): Promise<string> {
    return createHash("sha256")
        .update(await readFile(file))
        .digest("hex");
}

function messagePattern(template: string, version: string): RegExp {
    const escaped = template.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rendered = escaped.replaceAll(
        "\\{\\{version\\}\\}",
        version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    );
    return new RegExp(`^${rendered}$`);
}

function lineShape(groups: readonly VersionGroup[]): BumpShape {
    return {
        allowedPaths: groups.flatMap((group) => [...bumpShape(group).allowedPaths]),
        versionOnly: groups.flatMap((group) => [...bumpShape(group).versionOnly]),
    };
}

export async function runValidateBundleCommand(
    _program: Command,
    options: ValidateBundleOptions,
): Promise<void> {
    const root = process.cwd();
    const problems: string[] = [];
    try {
        const lock = await readLock(path.join(root, LOCK_FILE));
        const envelope = readEnvelope(JSON.parse(await readFile(options.envelope, "utf8")));

        if (envelope.configHash !== lock.configHash) {
            problems.push("envelope config hash does not match the lock");
        }
        if (!lock.config.channels.some((channel) => channel.name === envelope.channel)) {
            problems.push(`envelope channel ${envelope.channel} is not registered`);
        }
        if ((await sha256(options.bundle)) !== envelope.bundleSha256) {
            problems.push("bundle hash does not match the envelope");
        }
        if (options.body && (await sha256(options.body)) !== envelope.bodySha256) {
            problems.push("body hash does not match the envelope");
        }

        const driver = lock.config.versioning.groups[envelope.line];
        if (!driver || driver.role !== "driver") {
            throw new Error(`envelope line ${envelope.line} is not a driver group`);
        }
        const groups = [
            driver,
            ...Object.values(lock.config.versioning.groups).filter(
                (group) => group.role === "follower" && group.follows === envelope.line,
            ),
        ];

        const inspected = await new BundleInspector(new NodeCommandRunner()).inspect(
            options.bundle,
            envelope.parent,
        );
        if (inspected.commit.hash !== envelope.head) {
            problems.push(`bundle head ${inspected.commit.hash} does not match ${envelope.head}`);
        }
        const files = inspected.commit.files.map((file) => file.path).sort();
        const expectedFiles = [...envelope.files].sort();
        if (JSON.stringify(files) !== JSON.stringify(expectedFiles)) {
            problems.push("bundle file list does not match the envelope");
        }

        const report = checkBundle(inspected, lineShape(groups), {
            version: envelope.version,
            baseSha: envelope.parent,
            message: messagePattern(
                lock.config.releasePr?.commitMessage ?? "chore(version): v{{version}}",
                envelope.version,
            ),
        });
        problems.push(...report.problems);
    } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error));
    }

    if (problems.length > 0) {
        for (const problem of problems) console.error(problem);
        process.exitCode = 1;
        return;
    }
    console.log("bundle is valid");
}
