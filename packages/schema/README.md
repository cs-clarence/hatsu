# @hatsu-js/schema

Zod schemas and inferred types for `hatsu.config.ts` and the resolved lock. The committed
JSON Schema is generated, never hand-edited:

```sh
bun run schema:generate
```

`src/config.ts` is the source of truth. `src/json-schema.ts` converts it with
`z.toJSONSchema`; `json-schema.spec.ts` fails when `docs/schemas/hatsu.schema.json` drifts.

## Tasks

Run `omni run test -p @hatsu-js/schema` or `bun run test:unit` in this package. `build`
produces the package bundle; `check:types` type-checks sources and config files.
