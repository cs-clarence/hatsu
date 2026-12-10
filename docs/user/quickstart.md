# Quickstart: prepare a release locally

This tutorial takes an empty repository to a prepared release bundle. You create a commit that bumps the version, a changelog, a git bundle, and an envelope that describes the release. The commands in this tutorial do not contact GitHub.

## What you need

- Node 26 or newer: `node --version`
- Git: `git --version`
- git-cliff 2.14: `cargo binstall git-cliff@2.14.2`, then `git-cliff --version`
- A terminal and a directory where you can create a scratch repository

Bun is optional for this tutorial. You only need it if you build the Hatsu CLI from source.

## Step 1: get the Hatsu CLI

Install the pre-release CLI from npm:

```sh
npx @hatsu-js/cli@next --help
```

Or build the single-file bundle from source:

```sh
git clone https://github.com/cs-clarence/hatsu.git
cd hatsu
bun install
bun run build
export HATSU="$PWD/apps/cli/dist/bundle/hatsu.mjs"
node "$HATSU" --help
```

The output lists the commands, including `config`, `ci`, `plan`, and `prepare`.

The rest of the tutorial uses `$HATSU` for that path. If you use another shell, set the variable in the way that shell requires.

## Step 2: create a repository with one release

```sh
mkdir hatsu-demo
cd hatsu-demo
git init -b main
git config user.name "Hatsu Demo"
git config user.email "demo@example.com"
```

Create `package.json`:

```json
{
    "name": "hatsu-demo",
    "version": "0.1.0",
    "private": true
}
```

Commit the file and tag the first release:

```sh
git add package.json
git commit -m "feat: initial release"
git tag v0.1.0
```

## Step 3: add the Hatsu config

Create `hatsu.config.json`:

```json
{
    "schemaVersion": 1,
    "repository": { "forge": "github", "owner": "acme", "name": "hatsu-demo" },
    "engine": { "adapter": "git-cliff" },
    "channels": [
        {
            "name": "stable",
            "rank": 1,
            "preRelease": null,
            "supports": ["major", "minor", "patch"],
            "targets": { "npm": { "tag": "latest" } }
        }
    ],
    "versioning": {
        "groups": {
            "default": {
                "role": "driver",
                "versionSource": "package.json",
                "trigger": { "from": "paths", "include": ["**"] },
                "tag": "v{{version}}",
                "files": [{ "path": "package.json", "kind": "manifest" }],
                "changelog": { "path": "CHANGELOG.md" }
            }
        }
    },
    "publish": {
        "enabled": true,
        "publishers": [
            {
                "id": "npm",
                "adapter": "npm",
                "options": { "packages": [{ "name": "hatsu-demo", "dir": "." }] }
            }
        ]
    }
}
```

The config declares one stable channel, one version group, and one npm publisher. The group reads the version from `package.json`, writes the version back to that file, and renders `CHANGELOG.md` from conventional commits after the last `v` tag.

Resolve the config to the lock:

```sh
node "$HATSU" config resolve
```

Expected output:

```text
wrote hatsu.config.lock.json
```

Commit the lock before you plan. The release PR workflow reads the committed lock, so the local tutorial should match it:

```sh
git add hatsu.config.lock.json
git commit -m "chore: lock Hatsu config"
```

## Step 4: add a change to release

```sh
echo 'export const greet = () => "hello";' > greet.js
git add greet.js
git commit -m "feat: add greet"
```

The `feat` commit tells git-cliff that the next release is a minor bump.

## Step 5: plan the version

```sh
node "$HATSU" plan --channel stable
```

The output is JSON. The `plans` array has one entry with `"version": "0.2.0"` and `"kind": "minor"`. The command reads git state and writes nothing.

If `plans` is empty, read the `problems` array. A common cause is a dirty worktree or a commit that does not trigger a release.

## Step 6: prepare the release

```sh
node "$HATSU" prepare --version 0.2.0 --out-dir .hatsu
```

The command updates `package.json`, writes `CHANGELOG.md`, commits both files, and writes three files under `.hatsu/`:

- `release.bundle`: a git bundle with the bump commit
- `hatsu.bundle.json`: the envelope that describes the release data
- `pr-body.md`: the release PR body

The JSON output lists the commit, the changed files, and the artifact paths. Check the new commit:

```sh
git log -1 --oneline
```

The commit message is `chore(version): v0.2.0`.

Do not commit `.hatsu/`. It holds generated release data. Add it to `.gitignore` if your repository does not ignore generated output.

## Step 7: validate the bundle

```sh
node "$HATSU" validate-bundle \
  --bundle .hatsu/release.bundle \
  --envelope .hatsu/hatsu.bundle.json \
  --body .hatsu/pr-body.md
```

Expected output:

```text
bundle is valid
```

The command checks the envelope hashes, the config hash, the channel, the bundle contents, the parent commit, the commit message, and the paths the bump may change.

## Next steps

You have a release commit and validated data. To push it, open the pull request, tag the merge, and publish, configure GitHub Actions:

- [Configure Hatsu](configuration.md)
- [Use GitHub Actions](github-actions.md)
- [CLI reference](cli.md)
