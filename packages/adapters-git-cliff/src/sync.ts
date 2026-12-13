import {
    checkManagedBlock,
    effectiveCommits,
    syncManagedBlock,
    type Problems,
} from "@hatsu-js/core";
import type { Commits, ReleaseConfig } from "@hatsu-js/schema";

const COMMAND = "hatsu config sync";

function tomlString(value: string): string {
    return JSON.stringify(value);
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function cliffConfigPath(config: ReleaseConfig): string {
    const custom = config.engine.options?.config;
    return typeof custom === "string" && custom.length > 0 ? custom : "cliff.toml";
}

/** Derive git-cliff's `[git].tag_pattern` from the primary driver group's tag template. */
export function deriveCliffTagPattern(config: ReleaseConfig): string {
    const driver = Object.entries(config.versioning.groups).find(
        ([, group]) => group.role === "driver",
    );
    const line = driver?.[0] ?? "";
    const groupBase = line.split("/").at(-1) ?? line;
    const template = driver?.[1].tag ?? `${config.repository.tagPrefix}{{version}}`;
    const marker = "{{version}}";
    const at = template.indexOf(marker);
    if (at < 0) {
        return `^${escapeRegex(config.repository.tagPrefix)}(?P<version>[0-9]+\\.[0-9]+\\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?)$`;
    }
    const escapePart = (part: string) =>
        escapeRegex(part)
            .replaceAll("\\{\\{X.Y\\}\\}", "[0-9]+\\.[0-9]+")
            .replaceAll("\\{\\{X\\}\\}", "[0-9]+")
            .replaceAll("\\{\\{group\\}\\}", escapeRegex(line))
            .replaceAll("\\{\\{groupBaseName\\}\\}", escapeRegex(groupBase))
            .replaceAll("\\{\\{channel\\}\\}", ".*");
    const prefix = escapePart(template.slice(0, at));
    const suffix = escapePart(template.slice(at + marker.length));
    return `^${prefix}(?P<version>[0-9]+\\.[0-9]+\\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?)${suffix}$`;
}

export function renderCliffRemoteBlock(config: ReleaseConfig): string | null {
    if (config.repository.forge !== "github") return null;
    return [
        `owner = ${tomlString(config.repository.owner)}`,
        `repo = ${tomlString(config.repository.name)}`,
    ].join("\n");
}

export function renderCliffChangelogBlock(): string {
    return [
        "trim = true",
        'body = """',
        "{% if version %}\\",
        '## [{{ version }}] - {{ timestamp | date(format="%Y-%m-%d") }}',
        "{% else %}\\",
        "## [unreleased]",
        "{% endif %}\\",
        '{% for group, commits in commits | group_by(attribute="group") %}',
        "#### {{ group }}",
        "{% for commit in commits %}\\",
        '- {% if commit.scope %}(**{{ commit.scope }}**) {% endif %}{% if commit.breaking %}[**breaking**] {% endif %}{{ commit.message }} - ({{ commit.id | truncate(length=7, end="") }}) - {{ commit.author.name }}',
        "{% endfor %}\\",
        "{% endfor %}",
        '"""',
    ].join("\n");
}

/** Forge-enriched Tera `--body` template for GitHub release PR descriptions. */
export function renderGitHubPrNotesTemplate(
    config: ReleaseConfig,
    branch: string,
    previousTag?: string | null,
): string {
    const repoUrl = `https://github.com/${config.repository.owner}/${config.repository.name}`;
    const compareFrom = previousTag
        ? `{% if previous.version %}{{ previous.version }}{% else %}${previousTag}{% endif %}`
        : `{% if previous.version %}{{ previous.version }}{% else %}{{ version }}{% endif %}`;
    return [
        `{% if version %}## [{{ version }}](${repoUrl}/compare/${compareFrom}..${branch}) - {{ timestamp | date(format="%Y-%m-%d") }}{% else %}## [unreleased]{% endif %}`,
        '{% for group, commits in commits | group_by(attribute="group") %}',
        "#### {{ group }}",
        `{% for commit in commits %}- {% if commit.scope %}(**{{ commit.scope }}**) {% endif %}{% if commit.breaking %}[**breaking**] {% endif %}{{ commit.message }} - ([{{ commit.id | truncate(length=7, end="") }}](${repoUrl}/commit/{{ commit.id }})) - {% if commit.remote.username %}[@{{ commit.remote.username }}](https://github.com/{{ commit.remote.username }}){% else %}{{ commit.author.name }}{% endif %}`,
        "{% endfor %}{% endfor %}",
    ].join("\n");
}

export function renderCliffGitBlock(config: ReleaseConfig, commits?: Commits): string {
    const { types } = effectiveCommits(commits ?? config.commits);
    const tagPattern = deriveCliffTagPattern(config);
    const parsers = types.map((entry) => {
        const message = tomlString(`^${entry.type}`);
        if (entry.skip) return `    { message = ${message}, skip = true },`;
        const group = tomlString(entry.group ?? entry.type);
        return `    { message = ${message}, group = ${group} },`;
    });
    return [
        `tag_pattern = ${tomlString(tagPattern)}`,
        'sort_commits = "oldest"',
        "conventional_commits = true",
        "protect_breaking_commits = true",
        "commit_parsers = [",
        ...parsers,
        "]",
    ].join("\n");
}

export function renderCliffBumpBlock(commits?: Commits): string {
    const { types } = effectiveCommits(commits);
    const featIsMinor = types.some((entry) => entry.type === "feat" && entry.bump === "minor");
    const majorTypes = types
        .filter((entry) => entry.bump === "major" && !entry.skip)
        .map((entry) => entry.type);
    const minorTypes = types
        .filter(
            (entry) =>
                entry.bump === "minor" && !entry.skip && !(featIsMinor && entry.type === "feat"),
        )
        .map((entry) => entry.type);

    const lines = [
        `features_always_bump_minor = ${featIsMinor ? "true" : "false"}`,
        "breaking_always_bump_major = true",
    ];
    if (majorTypes.length > 0) {
        lines.push(`custom_major_increment_regex = ${tomlString(`^(${majorTypes.join("|")})`)}`);
    }
    if (minorTypes.length > 0) {
        lines.push(`custom_minor_increment_regex = ${tomlString(`^(${minorTypes.join("|")})`)}`);
    }
    return lines.join("\n");
}

/** Update the Hatsu-managed blocks in a `cliff.toml` document from `hatsu.config.lock.json`. */
export function syncCliffConfig(content: string, config: ReleaseConfig): string {
    let next = content;
    const remote = renderCliffRemoteBlock(config);
    if (remote !== null) {
        next = syncManagedBlock(next, "remote-github", COMMAND, remote, {
            afterHeader: "[remote.github]",
        });
    }
    next = syncManagedBlock(next, "changelog", COMMAND, renderCliffChangelogBlock(), {
        afterHeader: "[changelog]",
    });
    next = syncManagedBlock(next, "git", COMMAND, renderCliffGitBlock(config), {
        afterHeader: "[git]",
    });
    next = syncManagedBlock(next, "bump", COMMAND, renderCliffBumpBlock(config.commits), {
        afterHeader: "[bump]",
    });
    return next;
}

/** Verify that the Hatsu-managed blocks in `cliff.toml` match `hatsu.config.lock.json`. */
export function checkCliffConfig(content: string, config: ReleaseConfig): Problems {
    const problems: Problems = [];
    const remote = renderCliffRemoteBlock(config);
    if (remote !== null) {
        problems.push(...checkManagedBlock(content, "remote-github", COMMAND, remote));
    }
    problems.push(
        ...checkManagedBlock(content, "changelog", COMMAND, renderCliffChangelogBlock()),
        ...checkManagedBlock(content, "git", COMMAND, renderCliffGitBlock(config)),
        ...checkManagedBlock(content, "bump", COMMAND, renderCliffBumpBlock(config.commits)),
    );
    return problems;
}
