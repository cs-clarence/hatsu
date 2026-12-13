## [v0.2.0] - 2026-12-13

#### Bug Fixes
- (**git-cliff**) use --ignore-tags to roll up commits and preserve base compare link - (3b6472e) - Clarence Manuel
- (**push**) cancel superseded release-pr runs and force-update Hatsu release branches - (49120b2) - Clarence Manuel

#### Features
- (**changelog**) roll up lower-ranked channels dynamically with changelog.rollup - (1512536) - Clarence Manuel
- (**schema**) accept omitted, false, or null preRelease for stable channels - (6c4cab8) - Clarence Manuel
- (**schema**) accept false, null, or undefined for target.tag and follower.tag - (daf4336) - Clarence Manuel
- (**manifest-sync**) support nested manifest field paths (e.g. package.version) - (7bcfee6) - Clarence Manuel
- (**manifest-sync**) lossless JSONC/YAML/TOML round-tripping and native XML support - (4aad6d0) - Clarence Manuel
