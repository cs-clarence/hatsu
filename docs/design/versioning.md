# Versioning strategies

Two orthogonal axes are routinely conflated:

1. **Partitioning** — which artifacts share a version number.
2. **Triggering** — which changes cause a version to move.

"Called lockstep" and "called independent" are not modes; they are configurations of two group roles. Keeping the axes separate is what lets one repo be lockstep at the core, independent at the edges, and lockstep again for a docs bundle.

---

## Terms

| Term              | Means here                                                                                       | Not to be confused with |
| ----------------- | ------------------------------------------------------------------------------------------------ | ----------------------- |
| **version group** | a set of files that always carry one version (`versioning.groups`)                               | a release line          |
| **release line**  | a driver plus its followers: one version series, one tag, one publish run                        | a release train         |
| **channel**       | `rc`, `stable`, …; promotion order _within_ a line                                               | a line                  |
| **release train** | reserved for a _scheduled_ cadence that may span lines (future `trigger: schedule` / `snapshot`) | a release line          |

"Release train" is an established term, but for time-boxed coordinated releases — Eclipse's simultaneous release, a "every Tuesday" cadence — which is a different axis from version partitioning. A repository can have both: many release lines and one release train that ships them on a schedule. The name is kept for that feature rather than reused here.

---

## 1. Groups and roles

A **version group** is a set of files that always carry one version. Each group has one of two roles:

| Role       | Has a trigger | Version comes from                  | Owns a tag   | Members |
| ---------- | ------------- | ----------------------------------- | ------------ | ------- |
| `driver`   | yes           | its own bump (`engine` or explicit) | yes          | —       |
| `follower` | no            | the driver it follows               | no (default) | —       |

A **release line** is a driver plus its direct followers. It is derived, never declared.
Follower chains (a follower following another follower) are deferred; v0 is flat.

```
release line "core"                 release line "@acme/cli"
├── core          (driver, v1.2.3)  └── cli (driver, cli-v0.9.0)
├── tsconfig      (follower)
├── vite-config   (follower)
└── vitest-config (follower)
```

The unit is named a _release line_ because that is what the same concept is called in Node.js, OpenJDK, and Firefox: an independently versioned series that channels publish into. A `v22.x` line takes `Current`, `LTS`, and nightly releases; here a line takes `rc` and `stable` releases. Being derived, it is never a config field.

One release line ⇒ one release PR, one tag, one publish run. This is deliberate: a publish run is the expensive, credentialed, hard-to-undo step, so it is scoped by the tag that triggers it.

### The derived strategy names

| Configuration                          | Common name             |
| -------------------------------------- | ----------------------- |
| one driver, all other groups follow it | **lockstep** (monorepo) |
| every group is a driver                | **independent**         |
| some drivers with followers            | **hybrid**              |

`strategy` is not a field. It is inferred and reported by `hatsu config validate`, so it cannot contradict the groups.

---

## 2. Triggers

Only drivers declare `trigger`.

| `from`       | Bump when                                                                                         | v0    |
| ------------ | ------------------------------------------------------------------------------------------------- | ----- |
| `paths`      | a changed file matches `include` and not `exclude`, since the line's last tag                     | yes   |
| `manual`     | only with `plan --mode explicit`                                                                  | yes   |
| `deps`       | a package this group depends on is in the same change set (depth: `self`, `direct`, `transitive`) | later |
| `changesets` | the engine reads changeset files for the group                                                    | later |

Path triggering mirrors Launchpad's `monorepo.packages.core.include`. It is intentionally path-based rather than dependency-graph-based: it is auditable from the config alone and does not require reading every manifest's dependency graph on each run.

**Overlap rule.** Two drivers may both include a path — a change to `packages/shared/**` can legitimately release two lines. File _ownership_ may not overlap: every file belongs to exactly one group (enforced).

```ts
trigger: {
  from: "paths",
  include: ["packages/sdk/**", "apps/**"],
  exclude: ["**/*.md"],
}
```

**Who supplies the changes.** `Git`, not the version engine.

1. `Git.tags()` supplies the tag listing; core picks the line's highest matching tag. With no
   line tag, the range starts at the root.
2. `Git.changes(lastTag, HEAD)` returns `ChangedFile[]`.
3. Core matches each path against the trigger's `include` and `exclude`; `exclude` wins. A
   change outside the line is ignored, and a line with no match gets no plan.
4. Only after a match does the engine run: `VersionEngine.detect(ctx, channel)` supplies the
   base `X.Y.Z`. git-cliff maps to `git-cliff --bumped-version`, scoped to the line.
5. Core `planVersion` applies the channel, counter, and no-regression rules to produce the
   final version.

git-cliff is not the source of the changed-file set. It may read git internally, but the
`paths` decision is made from `ChangedFile` facts and the config, so it stays auditable. The
git-cliff adapter must scope its own detection to the same line paths and tag pattern
(`--include-path`, `--exclude-path`, `--tag-pattern`); otherwise a commit outside the line
could inflate the base version.

---

## 3. Version sources and counters

A driver declares where its current version is read:

- `versionSource: "<manifest path>"` (default) — read `.version`; `verify` additionally compares the tag against every group's manifest.
- `versionSource: "tags"` (later) — the highest matching tag is the source of truth.

Pre-release counters are per **release line** and per base version: the next `-rc.N` is the highest existing `v<base>-rc.N` for that line's tag plus one. Counters are compared as `BigInt`, so SemVer's unbounded numeric identifiers cannot lose precision. Two independent lines get two counters, not one global counter.

---

## 4. Tags and branches

A driver owns the tag template; a follower's `tag` defaults to `null`.

| Template                               | Meaning                        |
| -------------------------------------- | ------------------------------ |
| `v{{version}}`                         | global release tag (Launchpad) |
| `{{groupBaseName}}-v{{version}}`       | per-package tag                |
| `@scope/{{groupBaseName}}@{{version}}` | changesets-style tag           |

Variables: `{{version}}`, `{{groupBaseName}}`, `{{X}}`, `{{X.Y}}`, `{{channel}}`.

**Branch naming.** Release branches are `release/<version>` when the repository has exactly one driver, so ecosystem tooling that parses `release/<version>` keeps working. With more than one driver they are `release/<line>/<version>`, where `<line>` is the driver's group name. The rule is fixed, not configurable, so a branch name always maps back to one release line.

**Tag ⇒ publish.** The tag a driver owns is the only thing that starts a publish run. Followers never trigger a run of their own; they are published by the run their driver's tag starts.

---

## 5. Changelogs

One changelog per group, plus optional extra paths, all rendered by the `VersionEngine`:

```ts
changelog: {
    path: "CHANGELOG.md",
    also: ["packages/sdk/CHANGELOG.md"],
    scope: ["packages/sdk/**"],
}
```

`scope` defaults to the directories of the group’s file specs. The engine receives it as the
third argument to `changelog(ctx, range, scope)`; an adapter that cannot path-filter must fail
rather than write a section with commits outside the scope.

Range rules are per release line, not per repository:

- A **stable** release covers commits since the line's previous stable tag (pre-releases in between included).
- A **pre-release** covers commits since the line's previous tag of any kind.

Followers share the driver's version, so their changelog section carries the same version with only the commits touching their scope.

---

## 6. Internal dependencies

Three separate concerns, deliberately not merged:

1. **Range maintenance** — rewriting internal ranges (`workspace:^`, `^1.2.2`) when a dependency moves. `versioning.internalDependencies.range`: `preserve` (v0 default — Launchpad's `bun pm pack` rewrites `workspace:^`), `workspace`, `caret`, `exact`.
2. **Publish order** — a declared order that _must be a topological order_ of the internal dependency graph. Hatsu validates the config against the graph instead of trusting the list. Launchpad's `contracts → sdk → client-core → cli → mcp` is exactly this contract, checked rather than assumed.
3. **Cascade** — whether a dependent bumps because a dependency bumped. `internalDependencies.cascade`: `none` (v0) or `dependents` (bump B when A's new version falls outside B's declared range). Cascade is defined by _declared ranges_, never by "A changed", so it cannot cause spurious releases.

Cross-group ordering uses `after`:

```ts
cli: { ...group, after: ["sdk", "client-core"] }
```

`after` must form a DAG; a cycle or a reference to a missing group fails validation.

---

## 7. Interaction with channels

A channel applies to release lines, not to groups:

- **Release kind** comes from the line's base version (`patch` if `Z > 0`, `minor` if `Z = 0`, `major` for `X.0.0`); a channel that does not support the kind refuses it.
- **Targets** are per publisher and apply to the line's tag and artifacts.
- **Optional filter:** a driver may restrict itself to some channels (`channels: ["stable"]`), so an experimental line never opens an `rc` PR.
- **No regression** is evaluated per line: a lower-ranked channel never follows a higher-ranked one for the same `X.Y.Z` within that line.

---

## 8. Examples

### Launchpad: hybrid, one release line

Launchpad describes its tooling packages as independently versioned, but the supported bump (`--include-packages`) moves them in lockstep. Hatsu reproduces the supported behaviour with `follower`, and keeps genuine independence available with a second driver and its own tag.

```ts
const shipped = [
  "packages/services", "packages/database", "packages/dokku", "packages/auth",
  "packages/client-core", "packages/contracts", "packages/sdk", "packages/alias-router",
  "apps",
];

versioning: {
  groups: {
    core: {
      role: "driver",
      versionSource: "package.json",
      trigger: {
        from: "paths",
        include: [...shipped.map((d) => `${d}/**`), "containers/**", "docker-compose.yaml"],
      },
      tag: "v{{version}}",
      files: [
        { path: "package.json", kind: "manifest" },
        ...["packages/contracts", "packages/sdk", "packages/client-core", "apps/cli", "apps/mcp"]
          .map((d) => ({ path: `${d}/package.json`, kind: "manifest" as const })),
        { path: "bun.lock", kind: "lockfile", refresh: ["bun", "install", "--lockfile-only"] },
      ],
      changelog: { path: "CHANGELOG.md" },
      check: ["omni", "-i", "run", "check:versions"],
      after: [],
    },
    "@launchpad-kit/tsconfig": {
      role: "follower",
      follows: "core",
      files: [{ path: "packages/tsconfig/package.json", kind: "manifest" }],
      changelog: { path: "packages/tsconfig/CHANGELOG.md" },
    },
    // vite-config, vitest-config: same shape
  },
}
```

### pnpm-style independent

```ts
versioning: {
  groups: {
    sdk: { role: "driver", versionSource: "packages/sdk/package.json",
           trigger: { from: "paths", include: ["packages/sdk/**"] },
           tag: "{{groupBaseName}}-v{{version}}", files: [...] },
    cli: { role: "driver", versionSource: "apps/cli/package.json",
           trigger: { from: "paths", include: ["apps/cli/**"] },
           tag: "{{groupBaseName}}-v{{version}}", files: [...], after: ["sdk"] },
  },
}
```

### changesets-style (later)

`trigger.from: "changesets"` with the `changesets` engine adapter. The model does not change: changesets become the trigger, groups stay groups.

---

## 9. Validation

1. At least one `driver`.
2. Every `follows` names a `driver`; a follower cannot follow another follower in v0.
3. A follower declares no `trigger`, `versionSource`, or tag; `tag: null` is allowed only for readability. The schema enforces the discriminated union.
4. Every file path is owned by exactly one group. Trigger globs may overlap; ownership may not.
5. Every driver tag is unique and matches its channel's tag scheme.
6. `after` is acyclic and free of unknown groups.
7. Each publisher's package order is a topological order of the internal dependency graph.
8. `strategy` is reported, never asserted.

---

## 10. What Hatsu decides (pure, testable)

- Which groups form each release line.
- Which release lines have bump-worthy changes.
- The next version per release line (engine base + channel rules + counter).
- Which groups move, and to what version.
- Changelog ranges per release line.
- Tag set and branch name.
- Publish order.

The engine supplies the base version and changelog text; the adapters supply files, facts, and effects.

---

## 11. v0 scope

In: `driver`/`follower` with flat followers, `paths` + `manual` triggers, per-line counters, tag/branch schemes, one changelog per group, declared publish order validated topologically.

Later: follower chains, `deps` and `changesets` triggers, `tags` as version source, `cascade: dependents`, range policies beyond `preserve`, snapshot/nightly schemes.
