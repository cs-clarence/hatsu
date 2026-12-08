import type { Problems } from "./problems.ts";

export interface OrderedPackage {
    readonly name: string;
    readonly after?: readonly string[];
}

/**
 * The declared publish order must be a topological order of the internal dependency graph:
 * every `after` entry appears earlier.
 */
export function publishOrder(
    order: readonly string[],
    packages: readonly OrderedPackage[],
): Problems {
    const problems: Problems = [];
    if (new Set(order).size !== order.length) problems.push("publish order has duplicate packages");

    const index = new Map(order.map((name, position) => [name, position]));
    for (const pkg of packages) {
        const position = index.get(pkg.name);
        if (position === undefined) {
            problems.push(`${pkg.name} is missing from the publish order`);
            continue;
        }
        for (const dependency of pkg.after ?? []) {
            const dependencyPosition = index.get(dependency);
            if (dependencyPosition === undefined) {
                problems.push(`${pkg.name} depends on ${dependency}, which is not in the order`);
            } else if (dependencyPosition >= position) {
                problems.push(`${pkg.name} must be published after ${dependency}`);
            }
        }
    }
    return problems;
}
