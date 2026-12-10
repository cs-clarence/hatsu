# Custom publisher contract

A publisher is the only adapter that touches a registry with credentials, so its contract is
deliberately narrow: **core decides, the publisher applies, the publisher reports facts.**
A custom publisher is a _data protocol_, not a TypeScript plugin loaded from the repository.

## Why a protocol, not a plugin

Loading user `.ts` at publish time would hand repository code the Hatsu process, its
dependencies, and its whole environment inside the credentialed job. An `exec` publisher is
narrower and language-agnostic: it is an argv command, a curated environment, a working
directory, and one JSON document on stdin/stdout. It is still repository code with
credentials — see [Trust boundary](#trust-boundary) — but the surface is explicit and
reviewable.

The TypeScript `Publisher` interface in
[architecture.md](../architecture.md#44-artifactstore-publisher) is the in-process
reference; every hook maps 1:1 to a protocol message below, so built-in and custom
publishers are tested by the same conformance suite.

## Trust boundary

- A custom publisher runs in the credentialed phase. It **is** trusted repository code, like
  Launchpad's dependency-free `tooling/release-publish.ts`.
- It must declare `trust: "reviewed"`. A config change that adds or alters an `exec`
  publisher is a security-relevant change and is reviewed like a workflow file.
- The resolved lock records the exact command; `hatsu ci check` fails if an `exec` publisher
  is missing the flag or if the command differs from the lock.
- It runs with `argv` (no shell), `cwd` at the repository root, a curated environment, no
  interactive stdin, and no package-manager install.

## Configuration

```ts
publish: {
  publishers: [
    {
      id: "crates",
      adapter: "exec",
      order: 3,
      trust: "reviewed",
      capabilities: ["build", "publish", "inspect"],
      env: ["CARGO_REGISTRY_TOKEN"],
      timeoutSeconds: 600,
      hooks: {
        build:    { command: ["node", "tooling/crates-publisher.mjs", "build"] },
        snapshot: { command: ["node", "tooling/crates-publisher.mjs", "snapshot"] },
        publish:  { command: ["node", "tooling/crates-publisher.mjs", "publish"] },
        inspect:  { command: ["node", "tooling/crates-publisher.mjs", "inspect"] },
      },
    },
  ],
}
```

- `capabilities` is required for `exec` and static, because CI generation needs it before
  anything runs. `publish` is always implied. The runtime checks the declared set against
  the hooks present and fails on a mismatch.
- `env` is an allowlist. Only these names, plus `RELEASE_*`, are visible; everything else is
  removed.
- `timeoutSeconds` applies per hook and defaults to 600.

## Envelope

Every hook receives one JSON document on stdin and must write exactly one JSON document to
stdout. Logs go to stderr. Anything else on stdout is a protocol violation.

Request:

```json
{
    "protocol": 1,
    "hook": "snapshot",
    "publisher": "crates",
    "run": {
        "repository": "acme/widget",
        "baseBranch": "main",
        "tag": "v1.2.3",
        "version": "1.2.3",
        "channel": "stable",
        "line": "core",
        "commit": "9f3c1a2e4b5d6c7a8b9c0d1e2f3a4b5c6d7e8f90",
        "dryRun": false
    },
    "payload": { "tag": "crates" }
}
```

`payload` is the channel's target spec for this publisher
(`channels[].targets[publisher]`), validated by the adapter.

Response, success:

```json
{ "ok": true }
```

Response, failure:

```json
{ "ok": false, "problems": ["crates.io rejected 1.2.3: 409 conflict"] }
```

A non-zero exit is also a failure; `problems` is preferred because it reads better in the
release log.

## Hooks

| Hook         | Extra request fields       | Success response                            | Must be                                |
| ------------ | -------------------------- | ------------------------------------------- | -------------------------------------- |
| `snapshot`   | `targets: string[]`        | `targets: Record<tag, TargetState>`         | read-only                              |
| `build`      | —                          | `artifacts: Artifact[]`                     | write only to `$RELEASE_ARTIFACTS_DIR` |
| `stage`      | `artifacts: Artifact[]`    | `staged: { digest, reference }`             | immutable                              |
| `smoke`      | `staged`                   | —                                           | read-only                              |
| `publish`    | `plan: PlannedTarget[]`    | `results: PublishResult[]`                  | idempotent                             |
| `inspect`    | `version: string`          | `{ complete: boolean, problems: string[] }` | read-only                              |
| `postVerify` | `results: PublishResult[]` | —                                           | read-only                              |

A publisher that owns several packages or images may add a `resources` map to its artifact,
staged, target-state, and result documents, keyed by resource name. The top-level `digest` and
`reference` stay as a summary. Protocol `1` clients can ignore the map.

### `snapshot`

Returns facts only; it never decides:

```json
{
    "ok": true,
    "targets": {
        "1.2.3": { "exists": true, "version": "1.2.3", "digest": "sha256:ab…" },
        "1.2": { "exists": true, "version": "1.2.2" },
        "latest": { "exists": false }
    }
}
```

Core turns these facts into a `PublishPlan` using the channel's target rules and the
forward-only / immutability policy. A target the publisher cannot describe fails closed; it
is never read as "absent".

### `publish`

The plan is core's decision, and the publisher must apply it literally:

```json
{
    "protocol": 1,
    "hook": "publish",
    "publisher": "crates",
    "run": {
        "repository": "acme/widget",
        "baseBranch": "main",
        "tag": "v1.2.3",
        "version": "1.2.3",
        "channel": "stable",
        "line": "core",
        "commit": "9f3c1a2e4b5d6c7a8b9c0d1e2f3a4b5c6d7e8f90",
        "dryRun": false
    },
    "payload": { "tag": "crates" },
    "plan": [
        { "target": "1.2.3", "action": "create" },
        { "target": "1.2", "action": "move" },
        { "target": "latest", "action": "skip" }
    ]
}
```

```json
{
    "ok": true,
    "results": [
        { "target": "1.2.3", "action": "create", "digest": "sha256:ab…" },
        { "target": "1.2", "action": "move", "digest": "sha256:ab…" },
        { "target": "latest", "action": "skip" }
    ]
}
```

`action` is one of `create`, `move`, `skip`, `retry`. A publisher must not invent targets,
reorder them, or turn `skip` into a write.

## Dry run

`run.dryRun` is true for a rehearsal. The publisher may still `snapshot` and `inspect`, but it
must not create, move, or delete a registry target, write an attestation, or post a
verification result. `publish` is not called for a dry-run of the publish phase: Hatsu stops
after the core `PublishPlan` and prints it. `build` may produce local output under
`$RELEASE_ARTIFACTS_DIR` if the command asks for it; `stage` and `publish` must be no-ops or be
skipped.

## Obligations

1. **Idempotent.** Publishing a version that already exists is a `skip` only when content
   integrity matches; a mismatch is a failure, never an overwrite.
2. **Exact targets are immutable.** `X.Y.Z` is created once. A re-run of the same version
   must resolve to the same artifact or fail.
3. **Floating targets move forward only.** The core already omits backward moves; the
   publisher must not apply one if it receives one as a defence in depth.
4. **Truthful facts.** `snapshot` and `inspect` report what exists; "unverifiable" is a
   failure, not a pass. This is what makes the partial-release check safe.
5. **No source writes.** Build output goes to `$RELEASE_ARTIFACTS_DIR`; the repository tree is
   never modified.
6. **No secret echo.** Responses and stderr must not contain credential values; Hatsu
   redacts known secrets before logging, and the conformance suite checks it.

## Conformance

Custom publishers ship with a harness rather than a promise:

```
hatsu publisher test --publisher crates [--fixture <dir>]
```

It exercises, against the real hooks in a sandbox:

- envelope validity and `protocol: 1` agreement;
- every declared capability has a hook, and every hook is declared;
- `snapshot` is read-only (tree unchanged) and returns facts for every requested target;
- `snapshot → publish → snapshot` converges to all `skip` on the second run;
- a conflicting version fails instead of overwriting;
- timeout, non-zero exit, malformed JSON, and stdout noise are rejected;
- no allowlisted secret appears in stdout or stderr.

The harness is also how built-in publishers (`npm`, `oci`) are tested, so the semantics
cannot drift between the two paths.

## v0 status

The contract is specified now. `exec` is one adapter over the existing command runner; it
can land after the `npm` and `oci` built-ins without changing the model. Until then,
`publish.publishers[].adapter` accepts only the built-ins, and the conformance command is
built alongside the first built-in so both paths share the tests.
