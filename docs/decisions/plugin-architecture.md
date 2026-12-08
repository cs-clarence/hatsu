# Package-based adapter plugins

Date: 2026-12-08
Status: accepted

## Context

Hatsu's value is fixed policy over replaceable mechanisms. A plugin should feel like an
established package plugin: point at a package, optionally pass options, and let the package
provide adapters. Hatsu must not invent a second naming system for every capability, and the
same `plugins` declaration must work in TypeScript, JSON, and YAML.

## Decision

- `plugins` is a top-level config section, independent of config format:
    - array of package names: `plugins: ["@acme/hatsu-registries"]`
    - array of package/options maps: `plugins: [{ "@acme/hatsu-cloud": { region: "eu" } }]`
    - object map: `plugins: { "@acme/hatsu-cloud": { region: "eu" }, "@acme/hatsu-npm": {} }`
- TypeScript configs have one extra form: import the package's factory and call it.
    ```ts
    import ghcrPlugin from "@acme/hatsu-ghcr";
    export default defineConfig({
        plugins: [ghcrPlugin({ someOption: true })],
    });
    ```
    The resolver normalizes the result to `{ id, options }` for the lock; runtime re-loads the
    package and calls the same factory.
- A package's default export is a factory `(options) => HatsuPlugin`:
    ```ts
    interface HatsuPlugin {
        id: string; // package name, host-validated
        apiVersion: 1;
        options?: Record<string, unknown>;
        provides: {
            engine?: Record<string, EngineAdapter>;
            forge?: Record<string, ForgeAdapter>;
            artifactStore?: Record<string, ArtifactStoreAdapter>;
            publisher?: Record<string, PublisherAdapter>;
            ci?: Record<string, CiAdapter>;
        };
    }
    ```
    A plugin may provide several adapters, of several kinds.
- **Namespacing is the host's job.** A local id `ghcr` in plugin `@acme/hatsu-cloud` becomes
  `@acme/hatsu-cloud/ghcr`. Config references the namespaced id in the adapter slot:
  `publish.publishers[].adapter`, `engine.adapter`, `repository.forge`,
  `publish.artifacts.store`, `ci.adapter`.
- **Built-ins are special.** They are always available without a `plugins` entry, using their
  bare id (`npm`, `ghcr`, `github`, `cocogitto`, `ci`, `dir`), or explicitly as
  `builtin/<id>`. The `builtin` namespace and bare built-in ids are reserved.
- **Uniqueness is enforced by the host.** Plugin package ids are unique in `plugins`; local
  ids are unique within a plugin; fully qualified adapter ids are unique across built-ins and
  plugins; duplicate entries are an error, not merged.
- **Pinning and trust.** Plugin packages are normal repository dependencies. The package
  manager's lockfile pins them and the package manager installs them; Hatsu loads the installed
  package and ships no separate installer. Plugins are trusted code with the phase's
  credentials, but they implement ports only and cannot change SemVer, channels, bundle
  validation, publish planning, sync, or the lifecycle.
- **Conformance.** The plugin package owns its tests. Hatsu checks `apiVersion` and the
  exported `provides` shape at load; a mismatch is a refusal, never a silent fallback.
- The publisher `exec` adapter remains a built-in mechanism for repository scripts; it is not
  a package plugin.

## Consequences

- One `plugins` shape works in TS, JSON, and YAML; TS adds only the ergonomic factory call.
- Users reference namespaced ids, so two plugins can both provide a `ghcr` adapter without
  colliding.
- The lock records normalized `{ id, options }` entries; package versions stay in the package
  manager lock, not duplicated in Hatsu config.
- Runtime plugin loading is post-v0; the shape, namespacing, and validation rules are reserved
  now, and built-ins keep working unchanged.
