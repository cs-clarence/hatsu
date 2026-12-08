#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { Command } from "@commander-js/extra-typings";
import { runConfigCommand } from "./config.ts";

export function buildProgram(): Command {
    const program = new Command()
        .name("hatsu")
        .description("CI-agnostic release orchestrator")
        .version("0.0.0")
        .option("--dry-run", "print planned effects without writing");

    program
        .command("config")
        .description("Resolve, check, or validate hatsu.config.ts")
        .argument("<action>", "resolve, check, or validate")
        .option("--out <path>", "lock output path (resolve)")
        .option("--local", "merge hatsu.config.local.ts (resolve with --out)")
        .action(async (action, options) => {
            if (action !== "resolve" && action !== "check" && action !== "validate") {
                program.error(`unknown config action: ${action}`);
            }
            await runConfigCommand(program, action, options);
        });

    return program;
}

/** True when the invocation is a dry run; orchestration passes this to effect adapters. */
export function isDryRun(program: Command): boolean {
    return program.getOptionValue("dryRun") === true;
}

const isMain =
    process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
    buildProgram().parse();
}
