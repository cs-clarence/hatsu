import type { Problems } from "./problems.ts";

export interface Version {
    readonly major: bigint;
    readonly minor: bigint;
    readonly patch: bigint;
    readonly preRelease: readonly string[] | null;
    readonly build: readonly string[] | null;
    readonly raw: string;
}

const NUMERIC = /^(0|[1-9][0-9]*)$/;
const IDENTIFIER = /^[0-9A-Za-z-]+$/;

/** Parse SemVer 2.0.0, returning null for anything invalid. Build metadata is kept but not ordered. */
export function parseVersion(input: string): Version | null {
    const plus = input.indexOf("+");
    const withoutBuild = plus === -1 ? input : input.slice(0, plus);
    const build = plus === -1 ? null : input.slice(plus + 1).split(".");
    if (build && !build.every((id) => id.length > 0 && IDENTIFIER.test(id))) return null;

    const dash = withoutBuild.indexOf("-");
    const core = dash === -1 ? withoutBuild : withoutBuild.slice(0, dash);
    const preRelease = dash === -1 ? null : withoutBuild.slice(dash + 1).split(".");
    const parts = core.split(".");
    if (parts.length !== 3 || !parts.every((part) => NUMERIC.test(part))) return null;

    if (preRelease) {
        if (preRelease.length === 0) return null;
        for (const identifier of preRelease) {
            if (!identifier.length || !IDENTIFIER.test(identifier)) return null;
            if (/^[0-9]+$/.test(identifier) && !NUMERIC.test(identifier)) return null;
        }
    }

    return {
        major: BigInt(parts[0]!),
        minor: BigInt(parts[1]!),
        patch: BigInt(parts[2]!),
        preRelease,
        build,
        raw: input,
    };
}

export function formatVersion(version: Version): string {
    const core = `${version.major}.${version.minor}.${version.patch}`;
    const pre = version.preRelease ? `-${version.preRelease.join(".")}` : "";
    const build = version.build ? `+${version.build.join(".")}` : "";
    return `${core}${pre}${build}`;
}

export function versionProblems(input: string): Problems {
    return parseVersion(input) ? [] : [`${input} is not valid SemVer 2.0.0`];
}

export function isStable(input: string): boolean {
    return parseVersion(input)?.preRelease === null;
}
