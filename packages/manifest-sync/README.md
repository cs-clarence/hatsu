# @hatsu-js/manifest-sync

The built-in `ManifestSync` adapter: reads and writes version fields in declared files and
refreshes lockfiles. It works on exact paths from a group's file specs; it does not scan
directories or discover files.

## Behaviour

- `manifest` — parse JSON/JSONC, YAML, or TOML, update the top-level `version`, and serialize.
  JSON comments are preserved with `comment-json`.
- `pattern` — run the configured regex and replace the matched span with the `replace`
  template (with `{{version}}` substituted).
- `lockfile` — run the declared `refresh` command through the injected `CommandRunner` and
  report the lockfile changed if its content moved.
- `check` writes nothing; it compares the rendered result and returns the paths that differ.
- Missing files, missing `version` fields, unmatched patterns, and failed refresh commands
  fail closed.

## API

```ts
const sync = new BuiltinManifestSync({ system, runner });
await sync.read(groups);
await sync.check(group, "1.2.3");
await sync.write(group, "1.2.3");
```

`System` is `@omni-oss/system-interface`; production wires the Node implementation and tests
wire `VirtualSystem`.

## Provenance

The file-format and path-rewrite ideas are adapted from
[`omni-oss/omni`](https://github.com/omni-oss/omni) `scripts/set-version` at
`e595b68f525a4e3a984f9e2c9a2311f529040401` (MIT). This is not a
verbatim copy: Hatsu keeps exact declared paths, uses its own `FileSpec`/`VersionGroup` schema,
drops the directory scan and `set-version.yaml` config, adds the `{{version}}` template, and
delegates lockfile refresh to `CommandRunner`. See [`NOTICE`](../../NOTICE).
