import type { ConfigPartial, DeepPartial } from "@hatsu-js/config";
import type { VersionGroup } from "@hatsu-js/schema";

export interface NodeLibraryOptions {
    readonly name: string;
    readonly dir?: string;
    readonly packageManager?: "bun" | "npm" | "pnpm" | "yarn";
    readonly changelog?: string;
}

function join(dir: string, file: string): string {
    if (dir === "." || dir === "") return file;
    return `${dir.replace(/\/$/, "")}/${file}`;
}

function lockfileFor(packageManager: NodeLibraryOptions["packageManager"] = "bun") {
    switch (packageManager) {
        case "npm":
            return {
                path: "package-lock.json",
                refresh: ["npm", "install", "--package-lock-only"],
            };
        case "pnpm":
            return { path: "pnpm-lock.yaml", refresh: ["pnpm", "install", "--lockfile-only"] };
        case "yarn":
            return { path: "yarn.lock", refresh: ["yarn", "install", "--mode", "update-lockfile"] };
        default:
            return { path: "bun.lock", refresh: ["bun", "install", "--lockfile-only"] };
    }
}

/** One driver, a manifest and lockfile, a changelog, and the npm publisher. */
export function nodeLibrary(options: NodeLibraryOptions): ConfigPartial {
    const dir = options.dir ?? ".";
    const manifest = join(dir, "package.json");
    const changelog = options.changelog ?? join(dir, "CHANGELOG.md");
    const lockfile = lockfileFor(options.packageManager);

    return {
        channels: [
            {
                name: "stable",
                rank: 1,
                preRelease: null,
                supports: ["major", "minor", "patch"],
                targets: { npm: { tag: "latest" } },
            },
        ],
        versioning: {
            groups: {
                default: {
                    role: "driver",
                    versionSource: manifest,
                    trigger: { from: "paths", include: [dir === "." ? "**" : `${dir}/**`] },
                    tag: "v{{version}}",
                    files: [
                        { path: manifest, kind: "manifest" },
                        {
                            path: lockfile.path,
                            kind: "lockfile",
                            refresh: lockfile.refresh,
                        },
                    ],
                    changelog: { path: changelog },
                },
            },
        },
        publish: {
            enabled: true,
            publishers: [
                {
                    id: "npm",
                    adapter: "npm",
                    options: {
                        packages: [{ name: options.name, dir }],
                    },
                },
            ],
        },
    };
}

export interface MonorepoPackage {
    readonly name: string;
    readonly dir: string;
}

export interface NodeMonorepoOptions {
    /** The driver group's name; every package follows it. */
    readonly driver: string;
    readonly packages: readonly MonorepoPackage[];
    readonly changelog?: boolean;
}

/** One driver with every listed package as a follower, path-triggered by the driver. */
export function nodeMonorepo(options: NodeMonorepoOptions): ConfigPartial {
    const groups: Record<string, DeepPartial<VersionGroup>> = {};
    for (const pkg of options.packages) {
        const manifest = join(pkg.dir, "package.json");
        if (pkg.name === options.driver) {
            groups[pkg.name] = {
                role: "driver",
                versionSource: manifest,
                trigger: {
                    from: "paths",
                    include: options.packages.map((entry) =>
                        entry.dir === "." ? "**" : `${entry.dir}/**`,
                    ),
                },
                tag: "v{{version}}",
                files: [{ path: manifest, kind: "manifest" }],
                changelog:
                    options.changelog === false
                        ? undefined
                        : { path: join(pkg.dir, "CHANGELOG.md") },
            };
        } else {
            groups[pkg.name] = {
                role: "follower",
                follows: options.driver,
                files: [{ path: manifest, kind: "manifest" }],
                changelog:
                    options.changelog === false
                        ? undefined
                        : { path: join(pkg.dir, "CHANGELOG.md") },
            };
        }
    }

    return {
        channels: [
            {
                name: "stable",
                rank: 1,
                preRelease: null,
                supports: ["major", "minor", "patch"],
                targets: { npm: { tag: "latest" } },
            },
        ],
        versioning: { groups },
        publish: {
            enabled: true,
            publishers: [
                {
                    id: "npm",
                    adapter: "npm",
                    options: {
                        packages: options.packages.map((pkg) => ({ name: pkg.name, dir: pkg.dir })),
                    },
                },
            ],
        },
    };
}

export interface GithubActionsOptions {
    readonly node?: string;
    readonly pin?: "sha" | "tag";
}

/** The four workflow paths and the three approval environments. */
export function githubActions(options: GithubActionsOptions = {}): ConfigPartial {
    return {
        ci: {
            adapter: "github-actions",
            node: options.node ?? "26",
            pin: options.pin ?? "sha",
            workflows: {
                releasePr: ".github/workflows/release-pr.yaml",
                sync: ".github/workflows/release-pr-sync.yaml",
                tag: ".github/workflows/release-tag.yaml",
                publish: ".github/workflows/release.yaml",
                commits: ".github/workflows/commits.yaml",
            },
            environments: {
                releasePr: "release-pr",
                tag: "release-tag",
                publish: "release",
            },
        },
    };
}
