import type { Problems } from "./problems.ts";

export interface VersionFact {
    readonly path: string;
    readonly version: string;
}

/** The tag and every manifest in the line must carry the same version. */
export function versionAgreement(version: string, facts: readonly VersionFact[]): Problems {
    if (facts.length === 0) return ["the line has no version sources to compare"];
    const problems: Problems = [];
    for (const fact of facts) {
        if (fact.version !== version) {
            problems.push(`${fact.path} is ${fact.version}, expected ${version}`);
        }
    }
    return problems;
}
