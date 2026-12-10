# @hatsu-js/publisher-npm

npm publisher for Hatsu.

- `snapshot` queries the registry for every package and target. All packages in one publisher
  must agree on the target version; a split fails closed.
- `build` runs `npm pack` for each package when no config build command is set.
- `publish` publishes missing tarballs and moves dist-tags. An existing exact version is skipped.
- `inspect` and `postVerify` check that every package carries the release version.

The publisher expects the build output to contain npm tarballs. It reads `package/package.json`
from each `.tgz` to match a package name.
