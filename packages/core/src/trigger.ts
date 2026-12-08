import type { Trigger } from "@hatsu-js/schema";
import picomatch from "picomatch";

type PathMatcher = (path: string) => boolean;

function matcher(patterns: readonly string[] | undefined): PathMatcher | null {
    return patterns && patterns.length > 0 ? picomatch(patterns as string[], { dot: true }) : null;
}

/**
 * Does a changed-file set match a driver's path trigger?
 * `exclude` wins; an absent or empty `include` matches every path.
 * Non-path triggers are not evaluated here.
 */
export function triggerMatches(trigger: Trigger, changedPaths: readonly string[]): boolean {
    if (trigger.from !== "paths") return false;
    const include = matcher(trigger.include);
    const exclude = matcher(trigger.exclude);
    return changedPaths.some(
        (path) => (include === null || include(path)) && !(exclude?.(path) ?? false),
    );
}
