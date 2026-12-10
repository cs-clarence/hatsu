# @hatsu-js/artifact-store

SHA-256 artifact stores for Hatsu.

- `DirArtifactStore` hashes a directory of release artifacts, writes `SHA256SUMS`, and verifies
  the same files on a later `get`.
- `CiArtifactStore` uses the same local manifest; the generated workflow uploads the directory
  with `actions/upload-artifact`.

The digest is SHA-256 over the sorted `<hash>  <path>` lines, so a changed or missing file fails
verification instead of producing a new digest.
