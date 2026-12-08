import { spawn } from "node:child_process";
import type { CommandResult, CommandRunner } from "@hatsu-js/plugin-api";

/** Node implementation of the CommandRunner port: argv only, no shell. */
export class NodeCommandRunner implements CommandRunner {
    async run(
        command: readonly string[],
        options: { readonly cwd?: string; readonly env?: Record<string, string> } = {},
    ): Promise<CommandResult> {
        if (command.length === 0) throw new Error("command must not be empty");
        const [executable, ...args] = command;
        if (!executable) throw new Error("command must not be empty");

        return new Promise((resolve, reject) => {
            const child = spawn(executable, args, {
                cwd: options.cwd,
                env: options.env ? { ...process.env, ...options.env } : process.env,
                shell: false,
                stdio: ["ignore", "pipe", "pipe"],
            });
            let stdout = "";
            let stderr = "";
            child.stdout.setEncoding("utf8");
            child.stderr.setEncoding("utf8");
            child.stdout.on("data", (chunk: string) => {
                stdout += chunk;
            });
            child.stderr.on("data", (chunk: string) => {
                stderr += chunk;
            });
            child.on("error", reject);
            child.on("close", (code, signal) => {
                resolve({ code: code ?? (signal ? 1 : 0), stdout, stderr });
            });
        });
    }
}
