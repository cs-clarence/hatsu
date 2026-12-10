import { NpmPublisher, parseNpmOptions } from "@hatsu-js/publisher-npm";
import { OciPublisher, parseOciOptions } from "@hatsu-js/publisher-oci";
import type { CommandRunner, Publisher } from "@hatsu-js/plugin-api";
import type { ReleaseConfig } from "@hatsu-js/schema";

/** Construct the configured publishers in `order`, then by id. */
export function publishersFor(config: ReleaseConfig, runner: CommandRunner): Publisher[] {
    const configured = config.publish?.publishers ?? [];
    return [...configured]
        .sort(
            (left, right) =>
                (left.order ?? Number.MAX_SAFE_INTEGER) -
                    (right.order ?? Number.MAX_SAFE_INTEGER) || left.id.localeCompare(right.id),
        )
        .map((publisher) => {
            const adapter = publisher.adapter;
            if (adapter === "npm" || adapter === "builtin/npm") {
                return new NpmPublisher(
                    publisher.id,
                    parseNpmOptions(publisher as Record<string, unknown>),
                    runner,
                );
            }
            if (adapter === "oci" || adapter === "builtin/oci") {
                return new OciPublisher(
                    publisher.id,
                    parseOciOptions(publisher as Record<string, unknown>),
                    runner,
                );
            }
            throw new Error(`unsupported publisher adapter: ${adapter}`);
        });
}
