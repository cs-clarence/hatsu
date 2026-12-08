# @hatsu-js/config

Configuration authoring and resolution.

- `defineConfig` / `mergeConfig` — compose presets and overrides; objects merge, arrays replace,
  `undefined` is skipped.
- `canonicalJson` / `sha256Canonical` — RFC 8785 JCS and SHA-256 for the lock.
- `resolveConfig` — discover exactly one of `hatsu.config.ts`, `.yaml`, `.json`; evaluate or
  parse it; merge a local override only when requested; validate with the schema and the core
  semantic checks; normalize plugin declarations.
- `readLock` / `writeLock` / `checkLock` — lock I/O and stale-lock comparison.
- The CLI exposes it as `hatsu config resolve|check|validate`.

```sh
hatsu config resolve
hatsu config check
hatsu config validate
hatsu config resolve --local --out hatsu.config.lock.local.json
```

The resolver records `RELEASE_CONFIG_*` values in the lock and hashes `{ config, env }` with JCS.
Local overrides are never written to the committed lock.

## Tasks

Run `omni run test -p @hatsu-js/config` or `bun run test:unit` in this package. `build`
produces the package bundle; `check:types` type-checks sources and config files.
