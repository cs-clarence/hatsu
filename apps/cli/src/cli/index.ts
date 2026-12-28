#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Command } from "@commander-js/extra-typings";
import { runBuildCommand } from "../build.ts";
import { runCiCommand } from "../ci.ts";
import { runCommitVerifyCommand } from "../commit.ts";
import { runConfigCommand } from "../config.ts";
import { runPrCheckCommand } from "../dependencies.ts";
import { runHooksInstallCommand, runHooksUninstallCommand } from "../hooks.ts";
import {
    runPrOpenCommand,
    runPrSyncCommand,
    runPushCommand,
    runTagCreateCommand,
    runTagReconcileCommand,
    runTagWaitCommand,
} from "../forge-commands.ts";
import { runPlanCommand } from "../plan.ts";
import { runPostVerifyCommand } from "../post-verify.ts";
import { runPublishCommand } from "../publish.ts";
import { runSmokeCommand } from "../smoke.ts";
import { runStageCommand } from "../stage.ts";
import { runPublisherInitCommand } from "../publisher-init.ts";
import { runPublisherTestCommand } from "../publisher-test.ts";
import { runPrepareCommand } from "../prepare.ts";
import { runValidateBundleCommand } from "../validate-bundle.ts";
import { runVerifyCommand } from "../verify.ts";

export function buildProgram(): Command {
    const program = new Command()
        .name("hatsu")
        .description("CI-agnostic release orchestrator")
        .version("0.0.0", "-V, --app-version", "output the application version")
        .option("--dry-run", "print planned effects without writing");

    program
        .command("config")
        .description("Resolve, sync, check, or validate hatsu.config.ts")
        .argument("<action>", "resolve, sync, check, or validate")
        .option("--out <path>", "lock output path (resolve)")
        .option("--local", "merge hatsu.config.local.ts (resolve with --out)")
        .action(async (action, options) => {
            if (
                action !== "resolve" &&
                action !== "sync" &&
                action !== "check" &&
                action !== "validate"
            ) {
                program.error(`unknown config action: ${action}`);
            }
            await runConfigCommand(program, action, options);
        });

    const commit = program.command("commit").description("Commit message verification");
    commit
        .command("verify")
        .description("Verify a commit message file, inline message/PR title, or git revision range")
        .argument("[file]", "path to a commit message file")
        .option("--message <text>", "inline commit message or pull request title to verify")
        .option("--range <rev>", "git revision range to verify")
        .action(async (file, options) => {
            await runCommitVerifyCommand(file, options);
        });

    const hooks = program.command("hooks").description("Git hook installation");
    hooks
        .command("install")
        .description("Install Hatsu-managed git hooks")
        .option("--command <cmd>", "command used to invoke hatsu inside the hook")
        .action(async (options) => {
            await runHooksInstallCommand(program, options);
        });
    hooks
        .command("uninstall")
        .description("Remove Hatsu-managed blocks from git hooks")
        .action(async () => {
            await runHooksUninstallCommand(program);
        });

    const ci = program.command("ci").description("CI workflow generation");
    ci.command("generate")
        .description("Print or write the generated privilege-split workflows")
        .option("--write", "write the generated files")
        .action(async (options) => {
            await runCiCommand(program, "generate", options);
        });
    ci.command("check")
        .description("Check committed workflows for drift and security regressions")
        .action(async () => {
            await runCiCommand(program, "check", {});
        });
    ci.command("setup")
        .description("Create or update the GitHub Actions environments and deployment policies")
        .option(
            "--reviewer <spec>",
            "required reviewer for approval environments (user:<login>, team:<slug>, or <login>)",
            (value, previous: string[] = []) => [...previous, value],
            [] as string[],
        )
        .option("--no-prevent-self-review", "allow workflow actors to approve their own runs")
        .action(async (options) => {
            await runCiCommand(program, "setup", options);
        });
    ci.command("update-pins")
        .description("Resolve the latest full-SHA pins for all GitHub Actions used by workflows")
        .action(async () => {
            await runCiCommand(program, "update-pins", {});
        });

    program
        .command("plan")
        .description("Compute the next release version")
        .requiredOption("--channel <name>", "channel to plan")
        .option("--line <name>", "plan only the given driver line")
        .option("--mode <mode>", "auto or explicit", "auto")
        .option("--base <version>", "explicit version")
        .option("--timestamp <YYYYMMDDHHmmss>", "UTC timestamp override for snapshot channels")
        .option("--since <ref>", "baseline commit or tag for skipIfUnchanged checks")
        .action(async (options) => {
            if (options.mode !== "auto" && options.mode !== "explicit") {
                program.error(`unknown plan mode: ${options.mode}`);
            }
            await runPlanCommand(program, {
                channel: options.channel,
                line: options.line,
                mode: options.mode as "auto" | "explicit",
                base: options.base,
                timestamp: options.timestamp,
                since: options.since,
            });
        });

    program
        .command("prepare")
        .description("Create the bump commit, changelog, bundle, and PR body")
        .requiredOption("--version <version>", "version to prepare")
        .option("--line <line>", "driver line")
        .option("--channel <name>", "channel (derived from the version by default)")
        .option("--out-dir <dir>", "artifact output directory", ".hatsu")
        .action(async (options) => {
            await runPrepareCommand(program, options);
        });

    program
        .command("push")
        .description("Push a prepared bundle's commit to its release branch")
        .requiredOption("--bundle <file>", "git bundle")
        .requiredOption("--envelope <file>", "hatsu.bundle.json")
        .action(async (options) => {
            await runPushCommand(program, options);
        });

    const pr = program.command("pr").description("Release PR operations");
    pr.command("open")
        .description("Open the release PR")
        .requiredOption("--envelope <file>", "hatsu.bundle.json")
        .requiredOption("--body <file>", "PR body")
        .action(async (options) => {
            await runPrOpenCommand(program, options);
        });
    pr.command("sync")
        .description("Reconcile stale release PRs")
        .action(async () => {
            await runPrSyncCommand(program);
        });
    pr.command("check")
        .description("Verify release PR preconditions (dependsOn lines and publisher preflight)")
        .requiredOption("--branch <name>", "pull request head branch name")
        .option("--inspect", "also verify dependency lines are published on their registries")
        .option("--no-publish", "skip read-only publisher preflight checks")
        .action(async (options) => {
            await runPrCheckCommand(program, options);
        });

    const tag = program.command("tag").description("Tagging operations");
    tag.command("wait")
        .description("Wait for required checks on a commit")
        .requiredOption("--sha <sha>", "commit to wait on")
        .option("--timeout <seconds>", "timeout override")
        .action(async (options) => {
            await runTagWaitCommand(program, options);
        });
    tag.command("create")
        .description("Create the create-only release tag")
        .requiredOption("--version <version>", "version to tag")
        .requiredOption("--sha <sha>", "tag target")
        .option("--line <line>", "driver line")
        .action(async (options) => {
            await runTagCreateCommand(program, options);
        });
    tag.command("reconcile")
        .description("Create missing tags for merged release PRs")
        .option("--wait", "wait for pending required checks before tagging")
        .action(async (options) => {
            await runTagReconcileCommand(program, options);
        });

    program
        .command("verify")
        .description(
            "Verify a release tag or scheduled commit, its ancestry, versions, checks, and regressions",
        )
        .option("--tag <tag>", "release tag")
        .option("--channel <name>", "scheduled channel name for commit-mode verification")
        .option("--sha <sha>", "commit to verify (defaults to HEAD)")
        .option("--version <version>", "expected release version")
        .option("--line <line>", "expected driver line")
        .action(async (options) => {
            await runVerifyCommand(program, options);
        });

    program
        .command("guard")
        .description("Verify a release tag or scheduled commit before publishing")
        .argument("[tag]", "release tag")
        .option("--channel <name>", "scheduled channel name for commit-mode verification")
        .option("--sha <sha>", "commit to verify (defaults to HEAD)")
        .option("--version <version>", "expected release version")
        .option("--line <line>", "expected driver line")
        .action(async (tag, options) => {
            await runVerifyCommand(program, { tag, ...options });
        });

    program
        .command("build")
        .description("Build and checksum the release artifacts")
        .requiredOption("--version <version>", "version to build")
        .option("--line <line>", "driver line")
        .option("--tag <tag>", "release tag")
        .requiredOption("--out <dir>", "artifact output directory")
        .option(
            "--ephemeral",
            "rewrite manifests temporarily for a scheduled channel without committing",
        )
        .action(async (options) => {
            await runBuildCommand(program, options);
        });

    program
        .command("stage")
        .description("Push the release images to a staging tag")
        .requiredOption("--version <version>", "version to stage")
        .option("--line <line>", "driver line")
        .option("--tag <tag>", "release tag")
        .option("--channel <name>", "expected release channel")
        .requiredOption("--artifacts <dir>", "artifact directory")
        .option("--expected-digest <digest>", "expected artifact manifest digest from build")
        .action(async (options) => {
            await runStageCommand(program, options);
        });

    program
        .command("smoke")
        .description("Verify the staged release images")
        .requiredOption("--version <version>", "version to verify")
        .option("--line <line>", "driver line")
        .option("--tag <tag>", "release tag")
        .requiredOption("--artifacts <dir>", "artifact directory")
        .action(async (options) => {
            await runSmokeCommand(program, options);
        });

    program
        .command("publish")
        .description("Publish the release artifacts")
        .requiredOption("--version <version>", "version to publish")
        .option("--line <line>", "driver line")
        .option("--tag <tag>", "release tag")
        .option("--channel <name>", "expected release channel")
        .requiredOption("--artifacts <dir>", "artifact directory")
        .option("--publisher <id>", "publish only this publisher")
        .option("--expected-digest <digest>", "expected artifact manifest digest from build")
        .action(async (options) => {
            await runPublishCommand(program, options);
        });

    program
        .command("post-verify")
        .description("Verify the published release")
        .requiredOption("--version <version>", "version to verify")
        .option("--line <line>", "driver line")
        .option("--tag <tag>", "release tag")
        .action(async (options) => {
            await runPostVerifyCommand(program, options);
        });

    const publisher = program
        .command("publisher")
        .description("Publisher onboarding and diagnostics");
    publisher
        .command("test")
        .description("Check a publisher's adapter and capabilities")
        .requiredOption("--publisher <id>", "publisher id")
        .option("--fixture <dir>", "fixture directory")
        .action(async (options) => {
            await runPublisherTestCommand(program, options);
        });
    publisher
        .command("init")
        .description(
            "Idempotently bootstrap missing remote publisher resources before first release",
        )
        .option("--publisher <id>", "initialize only this publisher")
        .option("--line <name>", "driver line")
        .option("--seed-version <semver>", "placeholder SemVer for initial seed", "0.0.0")
        .option(
            "--adopt-baseline",
            "seed a Hatsu-marked baseline over an existing unmanaged resource",
        )
        .action(async (options) => {
            await runPublisherInitCommand(program, options);
        });

    program
        .command("validate-bundle")
        .description("Validate a prepared release bundle without checking it out")
        .requiredOption("--bundle <file>", "git bundle")
        .requiredOption("--envelope <file>", "hatsu.bundle.json")
        .option("--body <file>", "PR body")
        .option("--parent <sha>", "expected base commit SHA or ref")
        .action(async (options) => {
            await runValidateBundleCommand(program, options);
        });

    return program;
}

/** True when the invocation is a dry run; orchestration passes this to effect adapters. */
export function isDryRun(program: Command): boolean {
    return program.getOptionValue("dryRun") === true;
}

/** True when the current module was invoked as the CLI entrypoint, including via a symlinked bin. */
export function isMainModule(moduleUrl: string, entryPath: string | undefined): boolean {
    if (entryPath === undefined) {
        return false;
    }
    try {
        return realpathSync(fileURLToPath(moduleUrl)) === realpathSync(entryPath);
    } catch {
        return false;
    }
}

if (isMainModule(import.meta.url, process.argv[1])) {
    buildProgram().parse();
}
