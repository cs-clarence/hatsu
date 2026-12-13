import type {
    CheckRun,
    CommandRunner,
    EffectOptions,
    Forge,
    Marker,
    OpenPull,
    PullRequest,
} from "@hatsu-js/plugin-api";

export interface GitHubForgeOptions {
    readonly owner: string;
    readonly repo: string;
    readonly runner: CommandRunner;
    readonly token?: string;
    /** Local repository used by git push; defaults to the process cwd. */
    readonly cwd?: string;
    readonly remoteUrl?: string;
}

export class GitHubError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "GitHubError";
    }
}

interface GhPull {
    readonly number: number;
    readonly headRefName: string;
    readonly baseRefName: string;
    readonly title: string;
    readonly state: string;
    readonly headRefOid?: string;
    readonly baseRefOid?: string;
    readonly mergeCommit?: { oid?: string } | null;
}

function toPull(pull: GhPull): PullRequest {
    return {
        id: String(pull.number),
        number: pull.number,
        branch: pull.headRefName,
        base: pull.baseRefName,
        title: pull.title,
        state: pull.state.toLowerCase() as PullRequest["state"],
        headSha: pull.headRefOid ?? "",
        baseSha: pull.baseRefOid ?? "",
        mergeSha: pull.mergeCommit?.oid,
    };
}

const MARKER = /<!--\s*([^:>\s]+):([0-9a-f]{7,40})\s*-->/g;
const MAX_GITHUB_PR_BODY_LENGTH = 65_536;
const PR_BODY_TRUNCATION_SUFFIX =
    "\n\n_(truncated to fit GitHub's 65,536-character pull request body limit)_";

function fitGitHubPrBody(body: string): string {
    if (body.length <= MAX_GITHUB_PR_BODY_LENGTH) return body;
    const budget = MAX_GITHUB_PR_BODY_LENGTH - PR_BODY_TRUNCATION_SUFFIX.length;
    const slice = body.slice(0, budget);
    const lastNewline = slice.lastIndexOf("\n");
    const head = lastNewline > 0 ? slice.slice(0, lastNewline) : slice;
    return `${head}${PR_BODY_TRUNCATION_SUFFIX}`;
}

export class GitHubForge implements Forge {
    readonly id = "github";
    private readonly options: GitHubForgeOptions;

    constructor(options: GitHubForgeOptions) {
        this.options = options;
    }

    private async gh(args: readonly string[], stdin?: string): Promise<string> {
        const result = await this.options.runner.run(["gh", ...args], {
            cwd: this.options.cwd,
            env: this.options.token ? { GH_TOKEN: this.options.token } : undefined,
            stdin,
        });
        if (result.code !== 0) {
            throw new GitHubError(
                `gh ${args.join(" ")} failed (${result.code}): ${result.stderr.trim()}`,
            );
        }
        return result.stdout;
    }

    private async api(path: string, args: readonly string[] = []): Promise<unknown> {
        const output = await this.gh(["api", path, ...args]);
        return output.trim() ? (JSON.parse(output) as unknown) : null;
    }

    private async pull(number: string | number): Promise<PullRequest> {
        const raw = (await this.gh([
            "pr",
            "view",
            String(number),
            "--repo",
            `${this.options.owner}/${this.options.repo}`,
            "--json",
            "number,headRefName,baseRefName,title,state,headRefOid,baseRefOid,mergeCommit",
        ])) as string;
        return toPull(JSON.parse(raw) as GhPull);
    }

    async pushRef(
        commit: string,
        ref: string,
        options: EffectOptions & { readonly force?: boolean } = {},
    ): Promise<void> {
        if (options.dryRun) return;
        const remote =
            this.options.remoteUrl ??
            `https://github.com/${this.options.owner}/${this.options.repo}.git`;
        const env: Record<string, string> = {};
        if (this.options.token) {
            env.GIT_CONFIG_COUNT = "1";
            env.GIT_CONFIG_KEY_0 = `http.${remote}.extraheader`;
            env.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: basic ${Buffer.from(
                `x-access-token:${this.options.token}`,
            ).toString("base64")}`;
        }
        const args = options.force
            ? ["git", "push", "--force", remote, `${commit}:${ref}`]
            : ["git", "push", remote, `${commit}:${ref}`];
        const result = await this.options.runner.run(args, {
            cwd: this.options.cwd,
            env,
        });
        if (result.code !== 0) {
            throw new GitHubError(`git push failed (${result.code}): ${result.stderr.trim()}`);
        }
    }

    async deleteRef(ref: string, options: EffectOptions = {}): Promise<void> {
        if (options.dryRun) return;
        await this.gh([
            "api",
            "-X",
            "DELETE",
            `repos/${this.options.owner}/${this.options.repo}/git/refs/${ref.replace(/^refs\//, "")}`,
        ]);
    }

    async createTag(
        tag: string,
        commit: string,
        options: EffectOptions = {},
    ): Promise<"created" | "reused"> {
        if (options.dryRun) return "created";
        try {
            await this.api(`repos/${this.options.owner}/${this.options.repo}/git/refs`, [
                "-X",
                "POST",
                "-f",
                `ref=refs/tags/${tag}`,
                "-f",
                `sha=${commit}`,
            ]);
            return "created";
        } catch (error) {
            const existing = await this.api(
                `repos/${this.options.owner}/${this.options.repo}/git/ref/tags/${tag}`,
            ).catch(() => null);
            const object = (existing as { object?: { sha?: string } } | null)?.object?.sha;
            if (object === commit) return "reused";
            throw error;
        }
    }

    async pullRequests(
        query: { state?: "open" | "closed" | "merged" | "all" } = {},
    ): Promise<PullRequest[]> {
        const state = query.state ?? "open";
        const raw = await this.gh([
            "pr",
            "list",
            "--repo",
            `${this.options.owner}/${this.options.repo}`,
            "--state",
            state,
            "--json",
            "number,headRefName,baseRefName,title,state,headRefOid,baseRefOid,mergeCommit",
            "--limit",
            "100",
        ]);
        return (JSON.parse(raw) as GhPull[]).map(toPull);
    }

    async openPull(input: OpenPull, options: EffectOptions = {}): Promise<PullRequest> {
        if (options.dryRun) {
            return {
                id: "0",
                number: 0,
                branch: input.branch,
                base: input.base,
                title: input.title,
                state: "open",
                headSha: "",
                baseSha: input.base,
            };
        }
        try {
            await this.gh(
                [
                    "pr",
                    "create",
                    "--repo",
                    `${this.options.owner}/${this.options.repo}`,
                    "--head",
                    input.branch,
                    "--base",
                    input.base,
                    "--title",
                    input.title,
                    "--body-file",
                    "-",
                ],
                fitGitHubPrBody(input.body),
            );
        } catch (error) {
            if (!(error instanceof GitHubError)) throw error;
            const existing = await this.pull(input.branch).catch(() => null);
            if (existing?.state === "open") return existing;
            throw error;
        }
        const view = (await this.gh([
            "pr",
            "view",
            input.branch,
            "--repo",
            `${this.options.owner}/${this.options.repo}`,
            "--json",
            "number,headRefName,baseRefName,title,state,headRefOid,baseRefOid,mergeCommit",
        ])) as string;
        return toPull(JSON.parse(view) as GhPull);
    }

    async closePull(
        id: string,
        note: string,
        options: EffectOptions = {},
    ): Promise<"closed" | "already-closed"> {
        if (options.dryRun) return "closed";
        const current = await this.pull(id);
        if (current.state === "closed") return "already-closed";
        await this.gh([
            "pr",
            "close",
            id,
            "--repo",
            `${this.options.owner}/${this.options.repo}`,
            "--comment",
            note,
        ]);
        return "closed";
    }

    async reopenPull(id: string, options: EffectOptions = {}): Promise<void> {
        if (options.dryRun) return;
        await this.gh(["pr", "reopen", id, "--repo", `${this.options.owner}/${this.options.repo}`]);
    }

    async checks(commit: string): Promise<CheckRun[]> {
        const base = `repos/${this.options.owner}/${this.options.repo}/commits/${commit}`;
        const runs = (await this.api(`${base}/check-runs?per_page=100`)) as {
            check_runs?: {
                name: string;
                status: string;
                conclusion: string | null;
                completed_at: string | null;
                app?: { slug?: string } | null;
            }[];
        };
        const statuses = (await this.api(`${base}/statuses?per_page=100`)) as {
            context: string;
            state: string;
            created_at: string;
        }[];

        return [
            ...(runs.check_runs ?? []).map((run): CheckRun => ({
                name: run.name,
                app: run.app?.slug,
                status: run.status as CheckRun["status"],
                conclusion: run.conclusion as CheckRun["conclusion"],
                completedAt: run.completed_at ?? undefined,
            })),
            ...statuses.map((status): CheckRun => ({
                name: status.context,
                status: status.state === "pending" ? "in_progress" : "completed",
                conclusion:
                    status.state === "success"
                        ? "success"
                        : status.state === "pending"
                          ? null
                          : "failure",
                completedAt: status.created_at,
            })),
        ];
    }

    async dispatch(
        workflow: string,
        ref: string,
        inputs?: Record<string, string>,
        options: EffectOptions = {},
    ): Promise<void> {
        if (options.dryRun) return;
        const args = [
            "workflow",
            "run",
            workflow,
            "--repo",
            `${this.options.owner}/${this.options.repo}`,
            "--ref",
            ref,
        ];
        for (const [key, value] of Object.entries(inputs ?? {})) args.push("-f", `${key}=${value}`);
        await this.gh(args);
    }

    async markers(prefix: string): Promise<Marker[]> {
        const comments = (await this.api(
            `repos/${this.options.owner}/${this.options.repo}/issues/comments?per_page=100`,
        )) as { body?: string; issue_url?: string }[];
        const markers: Marker[] = [];
        for (const comment of comments) {
            for (const match of comment.body?.matchAll(MARKER) ?? []) {
                const name = match[1]!;
                const commit = match[2]!;
                if (!name.startsWith(prefix)) continue;
                markers.push({
                    name,
                    commit,
                    pullId: comment.issue_url?.split("/").at(-1),
                });
            }
        }
        return markers;
    }

    async writeMarker(
        pullId: string,
        name: string,
        commit: string,
        options: EffectOptions = {},
    ): Promise<void> {
        if (options.dryRun) return;
        await this.gh([
            "pr",
            "comment",
            pullId,
            "--repo",
            `${this.options.owner}/${this.options.repo}`,
            "--body",
            `<!-- ${name}:${commit} -->`,
        ]);
    }

    async deleteMarker(pullId: string, name: string, options: EffectOptions = {}): Promise<void> {
        if (options.dryRun) return;
        const comments = (await this.api(
            `repos/${this.options.owner}/${this.options.repo}/issues/${pullId}/comments?per_page=100`,
        )) as { id: number; body?: string }[];
        for (const comment of comments) {
            if (!comment.body?.includes(`<!-- ${name}:`)) continue;
            await this.gh([
                "api",
                "-X",
                "DELETE",
                `repos/${this.options.owner}/${this.options.repo}/issues/comments/${comment.id}`,
            ]);
        }
    }
}
