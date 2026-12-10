import { access, readdir } from "node:fs/promises";
import path from "node:path";
import type {
    ArtifactRef,
    CommandRunner,
    Completeness,
    PublishContext,
    PublishPlanEntry,
    PublishResult,
    Publisher,
    PublisherCapabilities,
    TargetState,
} from "@hatsu-js/plugin-api";

export interface NpmPackage {
    readonly name: string;
    readonly dir?: string;
}

export interface NpmPublisherOptions {
    readonly packages: readonly NpmPackage[];
    readonly provenance?: boolean;
    readonly fallbackTag?: string;
    readonly registry?: string;
}

export function parseNpmOptions(raw: Record<string, unknown>): NpmPublisherOptions {
    const packages = raw.packages;
    if (!Array.isArray(packages) || packages.length === 0) {
        throw new Error("npm publisher needs a non-empty packages list");
    }
    const parsed = packages.map((entry) => {
        if (typeof entry !== "object" || entry === null) {
            throw new Error("npm publisher packages must be objects");
        }
        const value = entry as Record<string, unknown>;
        if (typeof value.name !== "string" || value.name.length === 0) {
            throw new Error("npm publisher package needs a name");
        }
        if (value.dir !== undefined && typeof value.dir !== "string") {
            throw new Error("npm publisher package dir must be a string");
        }
        return { name: value.name, ...(typeof value.dir === "string" ? { dir: value.dir } : {}) };
    });
    return {
        packages: parsed,
        ...(typeof raw.provenance === "boolean" ? { provenance: raw.provenance } : {}),
        ...(typeof raw.fallbackTag === "string" ? { fallbackTag: raw.fallbackTag } : {}),
        ...(typeof raw.registry === "string" ? { registry: raw.registry } : {}),
    };
}

async function files(root: string, directory = root): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true });
    const found: string[] = [];
    for (const entry of entries) {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) found.push(...(await files(root, full)));
        else if (entry.isFile()) found.push(full);
    }
    return found;
}

export class NpmPublisher implements Publisher {
    readonly id: string;
    readonly capabilities: PublisherCapabilities = {
        build: true,
        stage: false,
        attest: false,
        smoke: false,
        inspect: true,
        postVerify: true,
    };

    private readonly options: NpmPublisherOptions;
    private readonly runner: CommandRunner;

    constructor(id: string, options: NpmPublisherOptions, runner: CommandRunner) {
        this.id = id;
        this.options = options;
        this.runner = runner;
    }

    private args(args: string[]): string[] {
        return this.options.registry ? [...args, "--registry", this.options.registry] : args;
    }

    private async view(name: string, target: string): Promise<string | null> {
        const result = await this.runner.run(
            this.args(["npm", "view", `${name}@${target}`, "version", "--json"]),
            { cwd: process.cwd() },
        );
        if (result.code !== 0) {
            if (/E404|not found|No match found/i.test(result.stderr)) return null;
            throw new Error(`npm view ${name}@${target} failed: ${result.stderr.trim()}`);
        }
        const parsed = JSON.parse(result.stdout) as unknown;
        if (typeof parsed === "string") return parsed;
        if (Array.isArray(parsed) && typeof parsed.at(-1) === "string")
            return parsed.at(-1) as string;
        throw new Error(`npm view ${name}@${target} returned an unexpected version`);
    }

    private async tarballs(
        ctx: PublishContext,
    ): Promise<Map<string, { path: string; version: string }>> {
        if (!ctx.artifactsDir) throw new Error("npm publish needs an artifacts directory");
        const found = new Map<string, { path: string; version: string }>();
        for (const file of (await files(ctx.artifactsDir)).filter((entry) =>
            entry.endsWith(".tgz"),
        )) {
            const result = await this.runner.run(["tar", "-xOf", file, "package/package.json"], {
                cwd: ctx.artifactsDir,
            });
            if (result.code !== 0) {
                throw new Error(`cannot read ${file}: ${result.stderr.trim()}`);
            }
            const manifest = JSON.parse(result.stdout) as { name?: unknown; version?: unknown };
            if (typeof manifest.name !== "string" || typeof manifest.version !== "string") {
                throw new Error(`${file} has no package name or version`);
            }
            found.set(manifest.name, { path: file, version: manifest.version });
        }
        if (found.size === 0) throw new Error("no npm tarballs found in the artifacts directory");
        return found;
    }

    async build(ctx: PublishContext): Promise<ArtifactRef> {
        if (!ctx.artifactsDir) throw new Error("npm build needs an artifacts directory");
        let useBunPack = false;
        try {
            await access(path.join(process.cwd(), "bun.lock"));
            useBunPack = true;
        } catch {
            useBunPack = false;
        }
        const tarballs: string[] = [];
        for (const pkg of this.options.packages) {
            const directory = path.resolve(process.cwd(), pkg.dir ?? ".");
            const command = useBunPack
                ? ["bun", "pm", "pack", "--destination", ctx.artifactsDir]
                : this.args(["npm", "pack", "--pack-destination", ctx.artifactsDir, "--json"]);
            const result = await this.runner.run(command, { cwd: directory });
            if (result.code !== 0) {
                throw new Error(
                    `${useBunPack ? "bun pm pack" : "npm pack"} for ${pkg.name} failed: ${result.stderr.trim()}`,
                );
            }
            if (!useBunPack) {
                try {
                    const packed = JSON.parse(result.stdout) as { filename?: unknown }[];
                    for (const entry of packed) {
                        if (typeof entry.filename === "string") {
                            tarballs.push(path.join(ctx.artifactsDir, entry.filename));
                        }
                    }
                } catch {
                    // The command's exit code is the contract; a missing JSON body is not fatal.
                }
            }
        }
        if (useBunPack) {
            const packed = (await files(ctx.artifactsDir)).filter((entry) =>
                entry.endsWith(".tgz"),
            );
            return { digest: "bun-pack", files: packed };
        }
        return { digest: "npm-pack", files: tarballs };
    }

    async snapshot(
        _ctx: PublishContext,
        targets: readonly string[],
    ): Promise<Record<string, TargetState>> {
        const states: Record<string, TargetState> = {};
        for (const target of targets) {
            const versions = new Map<string, string>();
            for (const pkg of this.options.packages) {
                const version = await this.view(pkg.name, target);
                if (version !== null) versions.set(pkg.name, version);
            }
            if (versions.size === 0) {
                states[target] = { exists: false };
                continue;
            }
            if (versions.size !== this.options.packages.length) {
                const missing = this.options.packages
                    .map((pkg) => pkg.name)
                    .filter((name) => !versions.has(name));
                throw new Error(`target ${target} is missing for ${missing.join(", ")}`);
            }
            const unique = new Set(versions.values());
            if (unique.size !== 1) {
                throw new Error(`target ${target} points at different versions across packages`);
            }
            states[target] = { exists: true, version: [...unique][0] };
        }
        return states;
    }

    async publish(
        ctx: PublishContext,
        plan: readonly PublishPlanEntry[],
    ): Promise<PublishResult[]> {
        if (ctx.dryRun) {
            return plan.map((entry) => ({ target: entry.target, action: entry.action }));
        }
        const tarballs = await this.tarballs(ctx);
        const fallbackTag = this.options.fallbackTag ?? "retry";

        for (const pkg of this.options.packages) {
            const tarball = tarballs.get(pkg.name);
            if (!tarball) throw new Error(`no tarball found for ${pkg.name}`);
            if ((await this.view(pkg.name, ctx.version)) === null) {
                const args = ["npm", "publish", tarball.path, "--tag", fallbackTag];
                if (this.options.provenance) args.push("--provenance");
                const result = await this.runner.run(this.args(args), { cwd: process.cwd() });
                if (result.code !== 0) {
                    throw new Error(`npm publish for ${pkg.name} failed: ${result.stderr.trim()}`);
                }
            }
            for (const entry of plan) {
                if (entry.target === ctx.version) continue;
                if (entry.action === "skip") {
                    if ((await this.view(pkg.name, entry.target)) !== ctx.version) {
                        throw new Error(
                            `${pkg.name}@${entry.target} is not ${ctx.version}; cannot skip`,
                        );
                    }
                    continue;
                }
                const result = await this.runner.run(
                    this.args([
                        "npm",
                        "dist-tag",
                        "add",
                        `${pkg.name}@${ctx.version}`,
                        entry.target,
                    ]),
                    { cwd: process.cwd() },
                );
                if (result.code !== 0) {
                    throw new Error(
                        `npm dist-tag ${entry.target} for ${pkg.name} failed: ${result.stderr.trim()}`,
                    );
                }
            }
        }

        return plan.map((entry) => ({ target: entry.target, action: entry.action }));
    }

    async inspect(_ctx: PublishContext, version: string): Promise<Completeness> {
        const problems: string[] = [];
        for (const pkg of this.options.packages) {
            if ((await this.view(pkg.name, version)) !== version) {
                problems.push(`${pkg.name} is missing ${version}`);
            }
        }
        return { complete: problems.length === 0, problems };
    }

    async postVerify(ctx: PublishContext, results: readonly PublishResult[]): Promise<void> {
        for (const result of results) {
            for (const pkg of this.options.packages) {
                if ((await this.view(pkg.name, result.target)) !== ctx.version) {
                    throw new Error(
                        `${pkg.name}@${result.target} does not point at ${ctx.version}`,
                    );
                }
            }
        }
    }
}
