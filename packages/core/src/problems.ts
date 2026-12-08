/** An ordered list of human-readable reasons a decision was refused. */
export type Problems = string[];

export function hasProblems(problems: readonly string[]): boolean {
    return problems.length > 0;
}

export function problem(...messages: string[]): Problems {
    return messages;
}
