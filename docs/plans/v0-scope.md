# v0 scope

## Assessment

- **Kind:** new project (greenfield, no code yet).
- **Risk tier:** High. The highest-risk parts are privilege-split bundle validation, create-only tagging, and publishing — touching a contract with an external registry and hard to reverse.
- **Verification:** test failure and rollback paths, not just the happy path; state residual risk per milestone.

## Goal

A repository can adopt Hatsu and get a working, privilege-split release pipeline —
release PR → sync → tag → publish — for GitHub + git-cliff + npm + an OCI registry,
configured entirely in `hatsu.config.ts`. Done means `examples/launchpad/` runs the
whole flow against a scratch repository and publishes one `rc` release, then reports
completion and undo steps.

## In scope (v0)

1. **Config** — `hatsu.config.ts` with `defineConfig` and types; presets
   `nodeLibrary`, `nodeMonorepo`, `githubActions`; resolver + `hatsu.config.lock.json`;
   static `hatsu.config.yaml`/`.json` escape hatch; `config resolve|check|validate`.
2. **Core policy** — pure decisions; may use trusted supporting libraries: SemVer, channel registry, planning and
   counters, `BumpShape` derivation, publish planning (forward-only, idempotent),
   partial-release comparison, abandonment ledger, config semantics.
3. **Lifecycle** — phases 1–4: `plan`, `prepare`, `validate-bundle`, `push`, `pr open`,
   `pr sync`; `tag wait`, `tag reconcile`, `tag create`; `guard`, `verify`, `build`, `stage`, `smoke`,
   `publish`, `post-verify`; a global `--dry-run` on every mutating command.
4. **Versioning** — `driver`/`follower` groups, release lines, `paths` + `manual`
   triggers, per-line counters, tag/branch schemes, one changelog per group, declared
   publish order validated topologically.
5. **Adapters** — `git-cliff` engine; `github` forge, CI runtime, and workflow
   generation; `npm` manifest sync + publisher; `oci` (GHCR) publisher; `builtin` file
   sync; `ci` and `dir` artifact stores; local `git`. The `plugins` config shape, host
   namespacing, and options are part of the design; package loading is post-v0.
6. **CI** — `ci generate` and `ci check` producing and drift-checking the four
   privilege-split GitHub Actions workflows.
7. **Acceptance fixture** — the Launchpad configuration, exercised end to end, with a dry run
   before the single real `rc` publish.

## Out of scope (deferred, on purpose)

- Scheduled channels, `snapshot` versioning, nightly, and a multi-line `trains:` object.
- Forges other than GitHub; runners other than GitHub Actions and local.
- Engines other than git-cliff; `deps`/`changesets` triggers; `tags` as version source;
  `cascade: dependents`.
- Publishers other than npm and OCI; artifact stores other than `ci` and `dir`.
- Bundle/PR size caps and other resource limits (`maxFileBytes`, PR body caps, tag length
  caps, artifact retention) — not v0 design.
- Third-party plugin loading; the `plugins` shape, host namespacing, and port contract are
  reserved now (see [plugin-architecture.md](decisions/plugin-architecture.md)).
- Follower chains (v0 is flat: followers point at a driver).
- Interactive approval beyond `--yes`; Windows.

## Assumptions and open questions

- Assumed: Node 26 LTS runtime with Bun 1.4 as the package manager and a root `catalog`,
  Vitest, GitHub as the only forge, GHCR as the OCI registry, and git-cliff 2.14 CLI semantics
  as observed locally.
- Decided: platform-neutral policy vocabulary, pre-existing CI checks as facts,
  `tagging.wait.mode` for poll versus CI-completion triggers, core-owned `BumpShape`, flat
  followers, a machine-independent lock that excludes local overrides, and a package-adapter
  contract for user-configurable mechanisms ([decisions/](../decisions/)).
- **Open:** the repository is not yet a git repo; `git init` and the remote are pending.

## Impact

Greenfield: no callers, no data, no migration. `docs/` already describes the target
shape; this plan turns it into code. The only external effects are pushing branches,
creating tags, and publishing packages/images — all confined to the acceptance fixture.

## Approach

Core-first, adapters second. The decisions are the product and the only part that must
be provably correct; adapters are thin and replaceable. Rejected: adapters-first (would
freeze policy in I/O code), YAML-only config (no composition), Bun as runtime (excluded by
product choice; Bun is the package manager only).

## Steps

| #   | Step                                                                          | Depends on | Verification                                                                                                        |
| --- | ----------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------- |
| M0  | Scaffold: `git init`, Bun workspace, TypeScript, Vitest, formatter/linter, CI | —          | `bun run test`, type-check, lint pass on an empty package                                                           |
| M1  | Core policy modules and tests                                                 | M0         | Unit + property tests; Launchpad edge cases (0.x, `-rc.01`, backports)                                              |
| M2  | Config types, presets, resolver, lock, static sources, commands               | M1         | Determinism test (resolve twice = same hash); schema validation of fixtures                                         |
| M3  | Phase 1–2 with git-cliff/git/github adapters                                  | M2         | Fake forge/git integration tests; bundle-refusal fixtures (wrong parent, extra line, mode)                          |
| M4  | Phase 3–4: tagging, artifacts, npm + OCI publishers                           | M3         | Fake registry/digest fixtures; `--dry-run` writes nothing; idempotent re-run; partial-release and abandonment cases |
| M5  | CI workflow generation and drift/security check                               | M2, M3     | Snapshot of generated files; each security invariant has a mutation that fails `ci check`                           |
| M6  | Acceptance: Launchpad fixture, end-to-end rehearsal                           | M1–M5      | Dry run, then one `rc` publish in a scratch repo; rollback notes                                                    |

Riskiest first: M3's bundle validation and M4's publish planning are tested before any
end-to-end run reaches a real registry.

## Risks

| Risk                                | Severity | Mitigation                                                                                         |
| ----------------------------------- | -------- | -------------------------------------------------------------------------------------------------- |
| A publish is irreversible           | High     | `--dry-run` first; explicit approval gate; idempotent skip only on verified integrity + provenance |
| Privilege split silently regresses  | High     | Generated workflows plus mutation-tested `ci check`                                                |
| Engine output hides manifest writes | Medium   | Hatsu owns `ManifestSync`; validate the bundle with `BumpShape`                                    |
| Scope creep into more adapters      | Medium   | This list is closed; new adapters are separate changes                                             |

## Undo

No data or migration. Code changes revert cleanly. A published package cannot be
unpublished: the undo path is the documented abandon + deprecate + fix-forward flow,
which is why M4 tests it before M6 publishes anything.

## Status

- Done: architecture, config, versioning, and boundary design (docs); M0 scaffold; M1 core
  policy decisions; M2 config schema, merge, presets, config semantics, JCS lock, resolver, and
  `hatsu config resolve|check|validate`; `manifest-sync`; local CommandRunner, Git, git-cliff,
  and `hatsu plan`.
- In progress: M3 real-credential integration; local plan/prepare/validate, push/PR open/sync, tag wait/create/reconcile, the GitHub runtime, and S6 CI generation are done. Next is S7 publishing.
- Detailed slices and per-item status: [v0-build.md](v0-build.md).
