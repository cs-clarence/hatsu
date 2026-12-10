import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ArtifactRef, ArtifactStore, EffectOptions } from "@hatsu-js/plugin-api";

function sha256(content: string | Buffer): string {
    return createHash("sha256").update(content).digest("hex");
}

function relativeFiles(root: string, files: readonly string[]): string[] {
    return [...new Set(files.map((file) => path.relative(root, path.resolve(root, file))))].sort();
}

/**
 * A directory-backed store. `put` hashes the files and writes a `SHA256SUMS` manifest beside
 * them; `get` re-hashes the same files and refuses a changed or missing set.
 */
export class DirArtifactStore implements ArtifactStore {
    readonly id: string = "dir";
    protected readonly root: string;

    constructor(root: string) {
        this.root = path.resolve(root);
    }

    async put(files: readonly string[], options: EffectOptions = {}): Promise<ArtifactRef> {
        const entries = relativeFiles(this.root, files);
        if (entries.length === 0) throw new Error("no artifacts to store");
        const lines: string[] = [];
        for (const file of entries) {
            const content = await readFile(path.join(this.root, file));
            lines.push(`${sha256(content)}  ${file}`);
        }
        const digest = `sha256:${sha256(`${lines.join("\n")}\n`)}`;
        if (!options.dryRun) {
            await writeFile(path.join(this.root, "SHA256SUMS"), `${lines.join("\n")}\n`, "utf8");
        }
        return { digest, files: entries };
    }

    async get(ref: ArtifactRef): Promise<ArtifactRef> {
        const entries = relativeFiles(this.root, ref.files);
        if (entries.length === 0) throw new Error("no artifacts to verify");
        const lines: string[] = [];
        for (const file of entries) {
            const content = await readFile(path.join(this.root, file));
            lines.push(`${sha256(content)}  ${file}`);
        }
        const digest = `sha256:${sha256(`${lines.join("\n")}\n`)}`;
        if (digest !== ref.digest) {
            throw new Error(`artifact digest ${digest} does not match ${ref.digest}`);
        }
        return { digest, files: entries };
    }
}

/** The CI store keeps the same local manifest; the workflow uploads the directory. */
export class CiArtifactStore extends DirArtifactStore {
    readonly id: string = "ci";
}
