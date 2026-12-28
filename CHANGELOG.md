## [v0.12.0] - 2026-12-28

#### Features
- (**publish**) configurable publisher credentials and CI-agnostic requirements (#90) - (e4ecb73) - Clarence Delmacio Manuel

## [v0.11.0] - 2026-12-28

#### Features
- (**cli**) verify publisher preflight on release PRs (#87) - (c9a0acc) - Clarence Delmacio Manuel

## [v0.10.0] - 2026-12-27

#### Features
- (**publish**) add Cloudflare Pages publisher and publisher init command (#84) - (d56f1cc) - Clarence Delmacio Manuel

## [v0.9.2] - 2026-12-27

#### Bug Fixes
- (**manifest-sync**) refresh lockfiles only after all groups in a line are written (#79) - (06b1de0) - Clarence Delmacio Manuel

## [v0.9.1] - 2026-12-26

#### Bug Fixes
- (**publish**) allow missing or mixed floating tags across multi-resource publishers (#76) - (b1fd8cf) - Clarence Delmacio Manuel

## [v0.9.0] - 2026-12-22

#### Bug Fixes
- (**core**) validate commit headers without parser preprocessing - (374054a) - Clarence Manuel

#### Features
- (**core**) support comma-separated commit scopes - (c38a0cd) - Clarence Manuel

## [v0.8.1] - 2026-12-21

#### Bug Fixes
- (**cli**) resolve symlinks when detecting CLI main module (#70) - (e4d6c84) - Clarence Delmacio Manuel

## [v0.8.0] - 2026-12-17

#### Bug Fixes
- (**cli**) track tags created during tag reconcile loop (#67) - (d1448b2) - Clarence Delmacio Manuel

#### Features
- (**ci**) add ci.setup for custom workspace setup actions (#66) - (ba88a59) - Clarence Delmacio Manuel

## [v0.7.2] - 2026-12-16

#### Bug Fixes
- (**publisher-oci**) read lowercase manifest key from buildx imagetools inspect JSON (#63) - (ccbcf09) - Clarence Delmacio Manuel

## [v0.7.1] - 2026-12-16

#### Bug Fixes
- (**publisher-oci**) pass --sbom=true to docker buildx build (#60) - (bde63d3) - Clarence Delmacio Manuel

## [v0.7.0] - 2026-12-16

#### Features
- (**versioning**) support optional non-triggering tags on follower groups (#57) - (805815d) - Clarence Delmacio Manuel

## [v0.6.2] - 2026-12-16

#### Bug Fixes
- (**release**) run build before check and test in publish.verify (#54) - (a6cd534) - Clarence Delmacio Manuel

## [v0.6.1] - 2026-12-16

#### Bug Fixes
- (**packages**) remove development source condition from published exports (#51) - (03a04c8) - Clarence Delmacio Manuel
- (**cli**) fail tag reconcile when required checks fail or time out (#52) - (70ac90e) - Clarence Delmacio Manuel

## [v0.6.0] - 2026-12-15

#### Features
- (**plan**) add previous release tag column and legend to plan report (#46) - (0aadc60) - Clarence Delmacio Manuel

## [v0.5.1] - 2026-12-15

#### Bug Fixes
- (**prepare**) prepend new release notes to existing changelog files (#44) - (456d074) - Clarence Delmacio Manuel
