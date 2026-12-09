import { GitCliffEngine } from "@hatsu-js/adapters-git-cliff";
import type { CommandRunner, VersionEngine } from "@hatsu-js/plugin-api";
import type { ReleaseConfig } from "@hatsu-js/schema";

/** Resolve the configured engine adapter. Unknown ids fail closed. */
export function engineFor(config: ReleaseConfig, runner: CommandRunner): VersionEngine {
    const adapter = config.engine.adapter;
    if (adapter === "git-cliff" || adapter === "builtin/git-cliff") {
        return new GitCliffEngine(runner);
    }
    throw new Error(`unsupported engine adapter: ${adapter}`);
}
