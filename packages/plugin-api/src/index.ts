import type { CheckRun, PublishPlanEntry, TargetState } from "@hatsu-js/core";
import type { Channel, ReleaseConfig, VersionGroup } from "@hatsu-js/schema";

export type { CheckRun, PublishPlanEntry, TargetState };

export const PLUGIN_API_VERSION = 1;
export type PluginApiVersion = typeof PLUGIN_API_VERSION;

export interface EngineContext {
    readonly config: ReleaseConfig;
    readonly line: string;
    readonly cwd?: string;
}

export interface ChangelogRange {
    readonly from: string | null;
    readonly to: string;
}

export interface ValidationResult<T = unknown> {
    readonly ok: boolean;
    readonly value?: T;
    readonly problems: readonly string[];
}

export type OptionsValidator<T = unknown> = (options: unknown) => ValidationResult<T>;

export interface VersionEngine {
    readonly id: string;
    readonly validateOptions?: OptionsValidator;
    detect(ctx: EngineContext, channel: Channel): Promise<string | null>;
    changelog(
        ctx: EngineContext,
        range: ChangelogRange,
        scope?: readonly string[],
        options?: { readonly bodyTemplate?: string; readonly skipTags?: readonly string[] },
    ): Promise<string>;
    verifyMessage?(ctx: EngineContext, message: string): Promise<string[]>;
    bump?(ctx: EngineContext, version: string): Promise<{ commit: string }>;
}

export interface ManifestSync {
    readonly id: string;
    read(groups: readonly VersionGroup[]): Promise<Record<string, string>>;
    write(group: VersionGroup, version: string): Promise<string[]>;
    writeAll?(groups: readonly VersionGroup[], version: string): Promise<string[]>;
    check(group: VersionGroup, version: string): Promise<string[]>;
}

export interface CommandResult {
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
}

export interface CommandRunner {
    run(
        command: readonly string[],
        options?: {
            readonly cwd?: string;
            readonly env?: Record<string, string>;
            readonly stdin?: string;
        },
    ): Promise<CommandResult>;
}

export interface CommitObject {
    readonly hash: string;
    readonly parents: readonly string[];
    readonly message: string;
    readonly tree: string;
}

export interface BundleEnvelope {
    readonly apiVersion: 1;
    readonly configHash: string;
    readonly version: string;
    readonly line: string;
    readonly channel: string;
    readonly head: string;
    readonly parent: string;
    readonly bodySha256: string;
    readonly bundleSha256: string;
    readonly files: readonly string[];
}

export interface ChangedFile {
    readonly path: string;
    readonly status: "added" | "modified" | "removed" | "renamed";
    readonly mode?: string;
}

export interface EffectOptions {
    /** Print/plan only: the adapter must not perform a remote or registry write. */
    readonly dryRun?: boolean;
}

export interface Git {
    head(): Promise<string>;
    revParse(ref: string): Promise<string>;
    isAncestor(commit: string, ref: string): Promise<boolean>;
    tags(): Promise<string[]>;
    commit(message: string, paths: readonly string[], options?: EffectOptions): Promise<string>;
    bundle(ref: string, out: string, options?: EffectOptions): Promise<void>;
    readCommit(ref: string): Promise<CommitObject>;
    changes(base: string, head: string): Promise<ChangedFile[]>;
    commitCount?(base: string | null, head: string): Promise<number>;
}

export interface PullRequest {
    readonly id: string;
    readonly number: number;
    readonly branch: string;
    readonly base: string;
    readonly title: string;
    readonly state: "open" | "closed" | "merged";
    readonly headSha: string;
    readonly baseSha: string;
    readonly mergeSha?: string;
}

export interface OpenPull {
    readonly branch: string;
    readonly base: string;
    readonly title: string;
    readonly body: string;
}

export interface Marker {
    readonly name: string;
    readonly commit: string;
    readonly pullId?: string;
}

export interface Forge {
    readonly id: string;
    pushRef(commit: string, ref: string, options?: EffectOptions): Promise<void>;
    deleteRef(ref: string, options?: EffectOptions): Promise<void>;
    createTag(tag: string, commit: string, options?: EffectOptions): Promise<"created" | "reused">;
    pullRequests(query?: {
        readonly state?: "open" | "closed" | "merged" | "all";
    }): Promise<PullRequest[]>;
    openPull(input: OpenPull, options?: EffectOptions): Promise<PullRequest>;
    closePull(
        id: string,
        note: string,
        options?: EffectOptions,
    ): Promise<"closed" | "already-closed">;
    reopenPull(id: string, options?: EffectOptions): Promise<void>;
    checks(commit: string): Promise<CheckRun[]>;
    dispatch(
        workflow: string,
        ref: string,
        inputs?: Record<string, string>,
        options?: EffectOptions,
    ): Promise<void>;
    markers(prefix: string): Promise<Marker[]>;
    writeMarker(
        pullId: string,
        name: string,
        commit: string,
        options?: EffectOptions,
    ): Promise<void>;
    deleteMarker(pullId: string, name: string, options?: EffectOptions): Promise<void>;
}

export interface ArtifactResource {
    readonly digest: string;
    readonly files?: readonly string[];
}

export interface ArtifactRef {
    readonly digest: string;
    readonly files: readonly string[];
    /** Per-resource artifacts for a publisher with several packages or images. */
    readonly resources?: Readonly<Record<string, ArtifactResource>>;
}

export interface ArtifactStore {
    readonly id: string;
    put(files: readonly string[], options?: EffectOptions): Promise<ArtifactRef>;
    get(ref: ArtifactRef): Promise<ArtifactRef>;
}

export interface PublishContext {
    readonly config: ReleaseConfig;
    readonly line: string;
    readonly tag: string;
    readonly version: string;
    readonly channel: Channel;
    readonly artifactsDir?: string;
    /** When true, compute and report only; no build output is published or moved. */
    readonly dryRun: boolean;
}

export interface PublisherCapabilities {
    readonly build: boolean;
    readonly stage: boolean;
    readonly attest: boolean;
    readonly smoke: boolean;
    readonly inspect: boolean;
    readonly postVerify: boolean;
    readonly init?: boolean;
}

export interface PublisherInitContext {
    readonly config: ReleaseConfig;
    readonly line: string;
    /** SemVer version used when seeding a missing package or baseline (default "0.0.0"). */
    readonly seedVersion: string;
    /**
     * Explicit opt-in to seed a Hatsu-marked baseline over an existing unmanaged resource
     * (for example, a Cloudflare Pages branch with a manual non-Hatsu deployment).
     * Defaults to false (fail closed).
     */
    readonly adoptBaseline: boolean;
    /** When true, inspect and report planned actions only; perform no remote writes. */
    readonly dryRun: boolean;
}

export type PublisherInitStatus = "created" | "seeded" | "existing" | "would-create" | "skipped";

export interface PublisherInitResourceOutcome {
    readonly resource: string;
    readonly status: PublisherInitStatus;
    readonly detail?: string;
}

export interface PublisherInitResult {
    readonly resources: readonly PublisherInitResourceOutcome[];
    /** Non-fatal operator follow-up instructions (e.g. configure npm Trusted Publisher). */
    readonly hints: readonly string[];
    /** Blocking errors; non-empty causes `hatsu publisher init` to exit non-zero. */
    readonly problems: readonly string[];
}

export interface StagedResource {
    readonly digest: string;
    readonly reference: string;
}

export interface StagedRef {
    readonly digest: string;
    readonly reference: string;
    /** Per-resource staging references for a publisher with several images. */
    readonly resources?: Readonly<Record<string, StagedResource>>;
}

export interface PublishResult {
    readonly target: string;
    readonly action: "create" | "move" | "skip" | "retry";
    readonly digest?: string;
    /** Per-resource results for a publisher with several packages or images. */
    readonly resources?: Readonly<Record<string, { digest?: string }>>;
}

export interface Completeness {
    readonly complete: boolean;
    readonly problems: readonly string[];
}

export interface Publisher {
    readonly id: string;
    readonly capabilities: PublisherCapabilities;
    readonly validateOptions?: OptionsValidator;
    build?(ctx: PublishContext): Promise<ArtifactRef>;
    stage?(ctx: PublishContext, artifacts: ArtifactRef): Promise<StagedRef>;
    smoke?(ctx: PublishContext, staged: StagedRef): Promise<void>;
    snapshot(ctx: PublishContext, targets: readonly string[]): Promise<Record<string, TargetState>>;
    publish(ctx: PublishContext, plan: readonly PublishPlanEntry[]): Promise<PublishResult[]>;
    postVerify?(ctx: PublishContext, results: readonly PublishResult[]): Promise<void>;
    inspect(ctx: PublishContext, version: string): Promise<Completeness>;
    init?(ctx: PublisherInitContext): Promise<PublisherInitResult>;
}

export interface CiRuntime {
    readonly id: string;
    setOutput(name: string, value: string): Promise<void>;
    summary(markdown: string): Promise<void>;
}

export interface GeneratedFile {
    readonly path: string;
    readonly content: string;
}

export interface WorkflowProblem {
    readonly path: string;
    readonly message: string;
}

/** The file operations `CiWorkflow.check` needs; satisfied by the CLI's system interface. */
export interface WorkflowFileSystem {
    pathExists(path: string): Promise<boolean>;
    readFileAsString(path: string): Promise<string>;
}

export interface CiWorkflow {
    readonly id: string;
    readonly validateOptions?: OptionsValidator;
    generate(config: ReleaseConfig): Promise<GeneratedFile[]>;
    check(config: ReleaseConfig, fs: WorkflowFileSystem): Promise<WorkflowProblem[]>;
}

export interface Ci {
    readonly runtime: CiRuntime;
    readonly workflow: CiWorkflow;
}

export interface Runtime {
    now(): Date;
    sleep(milliseconds: number): Promise<void>;
}

export interface Plugin {
    readonly id: string;
    readonly apiVersion: PluginApiVersion;
    readonly options?: Record<string, unknown>;
    readonly provides: {
        readonly engine?: Record<string, VersionEngine>;
        readonly forge?: Record<string, Forge>;
        readonly artifactStore?: Record<string, ArtifactStore>;
        readonly publisher?: Record<string, Publisher>;
        readonly ci?: Record<string, Ci>;
    };
}

export type PluginFactory = (options?: Record<string, unknown>) => Plugin;
