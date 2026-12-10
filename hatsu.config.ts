import { defineConfig } from "@hatsu-js/config";
import { githubActions } from "@hatsu-js/presets";

export default defineConfig(githubActions(), {
    repository: {
        forge: "github",
        owner: "cs-clarence",
        name: "hatsu",
        baseBranch: "main",
    },
    engine: {
        adapter: "git-cliff",
    },
    channels: [
        {
            name: "rc",
            rank: 1,
            preRelease: "-rc.N",
            supports: ["major", "minor", "patch"],
            targets: { npm: { tag: "next" } },
        },
        {
            name: "stable",
            rank: 2,
            preRelease: null,
            supports: ["major", "minor", "patch"],
            targets: { npm: { tag: "latest" } },
        },
    ],
    versioning: {
        groups: {
            core: {
                role: "driver",
                versionSource: "package.json",
                trigger: {
                    from: "paths",
                    include: [
                        "packages/schema/**",
                        "packages/core/**",
                        "packages/config/**",
                        "packages/presets/**",
                        "packages/plugin-api/**",
                        "packages/manifest-sync/**",
                        "packages/command-runner/**",
                        "packages/adapters-git/**",
                        "packages/adapters-git-cliff/**",
                        "packages/adapters-github/**",
                        "packages/artifact-store/**",
                        "packages/publisher-npm/**",
                        "packages/publisher-oci/**",
                        "apps/**",
                    ],
                },
                tag: "v{{version}}",
                files: [
                    { path: "package.json", kind: "manifest" },
                    { path: "apps/cli/package.json", kind: "manifest" },
                    {
                        path: "bun.lock",
                        kind: "lockfile",
                        refresh: ["bun", "install", "--lockfile-only"],
                    },
                ],
                changelog: { path: "CHANGELOG.md" },
            },
        },
    },
    releasePr: {
        enabled: true,
        defaultChannel: "rc",
    },
    ci: {
        adapter: "github-actions",
        node: "26",
        cli: {
            version: "0.1.0",
            integrity: "sha256-2TO8rBzF2Y/Bzm4HBMrm5BVYLa3oTYDSapouaxrESLk=",
        },
    },
    publish: {
        enabled: true,
        verify: [
            ["bun", "run", "check"],
            ["bun", "run", "test"],
            ["bun", "run", "build"],
        ],
        publishers: [
            {
                id: "npm",
                adapter: "npm",
                provenance: true,
                packages: [{ name: "@hatsu-js/cli", dir: "apps/cli" }],
            },
        ],
    },
});
