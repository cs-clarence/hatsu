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
                    { path: "packages/schema/package.json", kind: "manifest" },
                    { path: "packages/core/package.json", kind: "manifest" },
                    { path: "packages/plugin-api/package.json", kind: "manifest" },
                    { path: "packages/config/package.json", kind: "manifest" },
                    { path: "packages/presets/package.json", kind: "manifest" },
                    { path: "packages/command-runner/package.json", kind: "manifest" },
                    { path: "packages/manifest-sync/package.json", kind: "manifest" },
                    { path: "packages/artifact-store/package.json", kind: "manifest" },
                    { path: "packages/adapters-git/package.json", kind: "manifest" },
                    { path: "packages/adapters-git-cliff/package.json", kind: "manifest" },
                    { path: "packages/adapters-github/package.json", kind: "manifest" },
                    { path: "packages/publisher-npm/package.json", kind: "manifest" },
                    { path: "packages/publisher-oci/package.json", kind: "manifest" },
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
    tagging: {
        requiredChecks: [{ name: "CI Passed" }],
    },
    ci: {
        adapter: "github-actions",
        node: "26",
        cli: {
            version: "0.1.0",
            integrity: "sha256-Jyjcja08sjCRweknN0ssOPae77nLWRKC1CnjU3foSMc=",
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
                packages: [
                    { name: "@hatsu-js/schema", dir: "packages/schema" },
                    { name: "@hatsu-js/core", dir: "packages/core" },
                    { name: "@hatsu-js/plugin-api", dir: "packages/plugin-api" },
                    { name: "@hatsu-js/config", dir: "packages/config" },
                    { name: "@hatsu-js/presets", dir: "packages/presets" },
                    { name: "@hatsu-js/command-runner", dir: "packages/command-runner" },
                    { name: "@hatsu-js/manifest-sync", dir: "packages/manifest-sync" },
                    { name: "@hatsu-js/artifact-store", dir: "packages/artifact-store" },
                    { name: "@hatsu-js/adapters-git", dir: "packages/adapters-git" },
                    { name: "@hatsu-js/adapters-git-cliff", dir: "packages/adapters-git-cliff" },
                    { name: "@hatsu-js/adapters-github", dir: "packages/adapters-github" },
                    { name: "@hatsu-js/publisher-npm", dir: "packages/publisher-npm" },
                    { name: "@hatsu-js/publisher-oci", dir: "packages/publisher-oci" },
                    { name: "@hatsu-js/cli", dir: "apps/cli" },
                ],
            },
        ],
    },
});
