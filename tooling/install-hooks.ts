import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hook = path.join(root, ".git/hooks/commit-msg");
const script = `#!/bin/sh
set -e
root=$(git rev-parse --show-toplevel)
if git rev-parse --verify HEAD >/dev/null 2>&1 && git rev-parse --verify origin/main >/dev/null 2>&1; then
    bun "$root/tooling/verify-commit.ts" --range origin/main..HEAD
fi
bun "$root/tooling/verify-commit.ts" "$1"
`;

await mkdir(path.dirname(hook), { recursive: true });
await writeFile(hook, script, "utf8");
await chmod(hook, 0o755);
console.log(`wrote ${path.relative(root, hook)}`);
