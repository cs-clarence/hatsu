import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import type { CiRuntime } from "@hatsu-js/plugin-api";

export interface GitHubCiRuntimeOptions {
    readonly env?: Record<string, string | undefined>;
}

/** GitHub Actions output/summary files. */
export class GitHubCiRuntime implements CiRuntime {
    readonly id = "github-actions";
    private readonly env: Record<string, string | undefined>;

    constructor(options: GitHubCiRuntimeOptions = {}) {
        this.env = options.env ?? process.env;
    }

    private async append(file: string | undefined, content: string): Promise<void> {
        if (!file) return;
        await mkdir(path.dirname(file), { recursive: true });
        await appendFile(file, content, "utf8");
    }

    async setOutput(name: string, value: string): Promise<void> {
        await this.append(this.env.GITHUB_OUTPUT, `${name}=${value}\n`);
    }

    async summary(markdown: string): Promise<void> {
        await this.append(this.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
    }
}
