import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CiArtifactStore, DirArtifactStore } from "./index.ts";

const roots: string[] = [];

async function tempRoot(): Promise<string> {
    const root = await mkdtemp(path.join(os.tmpdir(), "hatsu-artifacts-"));
    roots.push(root);
    return root;
}

afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("DirArtifactStore", () => {
    it("hashes files and writes SHA256SUMS", async () => {
        const root = await tempRoot();
        await writeFile(path.join(root, "a.tgz"), "a");
        await writeFile(path.join(root, "b.tgz"), "b");
        const store = new DirArtifactStore(root);

        const ref = await store.put(["a.tgz", "b.tgz"]);

        expect(ref.files).toEqual(["a.tgz", "b.tgz"]);
        expect(ref.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
        expect(await readFile(path.join(root, "SHA256SUMS"), "utf8")).toContain("a.tgz");
        expect(await store.get(ref)).toEqual(ref);
    });

    it("refuses a changed or missing file", async () => {
        const root = await tempRoot();
        await writeFile(path.join(root, "a.tgz"), "a");
        const store = new DirArtifactStore(root);
        const ref = await store.put(["a.tgz"]);

        await writeFile(path.join(root, "a.tgz"), "changed");
        await expect(store.get(ref)).rejects.toThrow(/does not match/);

        await rm(path.join(root, "a.tgz"));
        await expect(store.get(ref)).rejects.toThrow();
    });

    it("does not write SHA256SUMS in a dry run", async () => {
        const root = await tempRoot();
        await writeFile(path.join(root, "a.tgz"), "a");
        const store = new DirArtifactStore(root);

        const ref = await store.put(["a.tgz"], { dryRun: true });

        expect(ref.digest).toMatch(/^sha256:/);
        await expect(readFile(path.join(root, "SHA256SUMS"))).rejects.toThrow();
    });

    it("fails when there is nothing to store", async () => {
        const store = new DirArtifactStore(await tempRoot());
        await expect(store.put([])).rejects.toThrow("no artifacts");
    });

    it("uses the ci id for the CI store", async () => {
        expect(new CiArtifactStore(await tempRoot()).id).toBe("ci");
    });
});
