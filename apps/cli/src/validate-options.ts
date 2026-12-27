import { validateGitCliffOptions } from "@hatsu-js/adapters-git-cliff";
import {
    validateGitHubActionsOptions,
    validateGitHubReleaseOptions,
} from "@hatsu-js/adapters-github";
import type { Problems } from "@hatsu-js/core";
import type { OptionsValidator } from "@hatsu-js/plugin-api";
import { validateNpmOptions } from "@hatsu-js/publisher-npm";
import { validateCloudflarePagesOptions } from "@hatsu-js/publisher-cloudflare-pages";
import { validateOciOptions } from "@hatsu-js/publisher-oci";
import type { ReleaseConfig } from "@hatsu-js/schema";

const ENGINE_VALIDATORS: Record<string, OptionsValidator> = {
    "git-cliff": validateGitCliffOptions,
    "builtin/git-cliff": validateGitCliffOptions,
};

const CI_VALIDATORS: Record<string, OptionsValidator> = {
    "github-actions": validateGitHubActionsOptions,
    "builtin/github-actions": validateGitHubActionsOptions,
};

const PUBLISHER_VALIDATORS: Record<string, OptionsValidator> = {
    npm: validateNpmOptions,
    "builtin/npm": validateNpmOptions,
    oci: validateOciOptions,
    "builtin/oci": validateOciOptions,
    "github-release": validateGitHubReleaseOptions,
    "builtin/github-release": validateGitHubReleaseOptions,
    "cloudflare-pages": validateCloudflarePagesOptions,
    "builtin/cloudflare-pages": validateCloudflarePagesOptions,
};

/** Run each registered adapter's `validateOptions` hook against the resolved config. */
export function validateAdapterOptions(config: ReleaseConfig): Problems {
    const problems: Problems = [];

    const engineValidator = ENGINE_VALIDATORS[config.engine.adapter];
    if (engineValidator) {
        const result = engineValidator(config.engine.options);
        if (!result.ok) {
            problems.push(...result.problems.map((problem) => `engine.options: ${problem}`));
        }
    }

    if (config.ci) {
        const ciValidator = CI_VALIDATORS[config.ci.adapter];
        if (ciValidator) {
            const result = ciValidator(config.ci.options);
            if (!result.ok) {
                problems.push(...result.problems.map((problem) => `ci.options: ${problem}`));
            }
        }
    }

    for (const publisher of config.publish?.publishers ?? []) {
        const validator = PUBLISHER_VALIDATORS[publisher.adapter];
        if (!validator) continue;
        const result = validator(publisher.options ?? {});
        if (!result.ok) {
            problems.push(
                ...result.problems.map(
                    (problem) => `publish.publishers[${publisher.id}].options: ${problem}`,
                ),
            );
        }
    }

    return problems;
}
