# @hatsu-js/publisher-oci

OCI publisher for Hatsu.

- `build` writes one OCI archive per image with the version and revision labels.
- `stage` loads each archive, pushes a staging tag, and records the image digest.
- `smoke` verifies the staged image labels.
- `publish` copies the staged manifests to the exact and floating tags with
  `docker buildx imagetools create`.
- `inspect` and `postVerify` check the version label on every image.

The publisher expects Docker with buildx and a logged-in registry. The generated workflow pins
`docker/login-action` and grants `packages: write`.
