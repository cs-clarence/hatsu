import { GitHubReleasePublisher, parseGitHubReleaseOptions } from "@hatsu-js/adapters-github";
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
                    parseNpmOptions(publisher.options ?? {}),
                    runner,
                );
            }
            if (adapter === "oci" || adapter === "builtin/oci") {
                return new OciPublisher(
                    publisher.id,
                    parseOciOptions(publisher.options ?? {}),
                    runner,
                );
            }
            if (adapter === "github-release" || adapter === "builtin/github-release") {
                return new GitHubReleasePublisher(
                    publisher.id,
                    parseGitHubReleaseOptions(publisher.options ?? {}),
                    runner,
                );
            }
            throw new Error(`unsupported publisher adapter: ${adapter}`);
        });
}
