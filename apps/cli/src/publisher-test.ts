import path from "node:path";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import type { Command } from "@commander-js/extra-typings";
import { publishersFor } from "./publishers.ts";

export interface PublisherTestCommandOptions {
    readonly publisher: string;
    readonly fixture?: string;
}

export async function runPublisherTestCommand(
    _program: Command,
    options: PublisherTestCommandOptions,
): Promise<void> {
    try {
        const lock = await readLock(path.join(process.cwd(), LOCK_FILE));
        const publishers = publishersFor(lock.config, new NodeCommandRunner());
        const publisher = publishers.find((entry) => entry.id === options.publisher);
        if (!publisher) throw new Error(`unknown publisher: ${options.publisher}`);
        console.log(
            JSON.stringify(
                {
                    publisher: publisher.id,
                    capabilities: publisher.capabilities,
                    fixture: options.fixture ?? null,
                },
                null,
                4,
            ),
        );
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
