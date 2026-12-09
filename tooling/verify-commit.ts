import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const TYPES = "build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test";
const HEADER = new RegExp(`^(${TYPES})(\\([a-z0-9._/-]+\\))?!?: .+`);
const SKIP = /^(Merge |fixup! |squash! |amend! )/;

function problems(message: string): string[] {
    const header = message.split("\n")[0]?.trim() ?? "";
    if (header.length === 0) return ["empty commit message"];
    if (SKIP.test(header)) return [];
    if (header.length > 100) return ["commit header is longer than 100 characters"];
    return HEADER.test(header) ? [] : [`"${header}" is not a conventional commit`];
}

function checkFile(file: string): string[] {
    return problems(readFileSync(file, "utf8"));
}

function checkRange(range: string): string[] {
    const result = spawnSync("git", ["log", "--no-merges", "--format=%B%x00", range], {
        encoding: "utf8",
    });
    if (result.status !== 0) return [`git log failed: ${result.stderr.trim()}`];
    return result.stdout
        .split("\0")
        .map((message) => message.trim())
        .filter(Boolean)
        .flatMap((message) => problems(message));
}

const [argument, range] = process.argv.slice(2);
if (!argument) {
    console.error("usage: bun tooling/verify-commit.ts <message-file> | --range <rev>");
    process.exit(2);
}

const found = argument === "--range" ? checkRange(range ?? "HEAD") : checkFile(argument);

for (const problem of found) console.error(problem);
if (found.length > 0) process.exit(1);
