# Hatsu

Hatsu runs a release from one repository config. It plans the next version, prepares one reviewable release commit, opens the release PR, creates the tag after the required checks pass, and starts the publish workflow. It does not run your tests or replace your CI.

Hatsu is for maintainers of GitHub repositories that use git-cliff and Node or Bun. v0 is pre-release: local planning, release PRs, and tags work. Publishing and other forges are planned.

## Use Hatsu

Build the CLI and see the command list:

```sh
bun install
bun run build
node apps/cli/dist/bundle/hatsu.mjs --help
```

- [User docs](docs/user/README.md)
- [Quickstart](docs/user/quickstart.md)
- [CLI reference](docs/user/cli.md)

## Develop

```sh
bun install
bun run check   # types, lint, format
bun run test
bun run build
```

- Architecture: [docs/architecture.md](docs/architecture.md)
- Config reference: [docs/config-schema.md](docs/config-schema.md)
- Design: [docs/design/](docs/design/)
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md)

## License

Apache-2.0. See [LICENSE](LICENSE).
