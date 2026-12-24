// src/utils/foliaIgnore.ts
// Parses root-level .foliaignore rules and matches import-relative file-system paths.

/**
 * One rule of a .foliaignore file as the settings page shows it: what it matches, and whether it
 * puts a path back, names a directory only, carries a wildcard, or is pinned to its own directory.
 */
export interface FoliaIgnoreRuleDescription {
    /** The line as written in the file, trimmed of its line ending and outer blanks. */
    text: string;
    /** 1-based line in the file, so a rule can be taken out of the same text. */
    line: number;
    /** What the rule matches: without the leading `!`, a trailing `/` or a leading `/`. */
    pattern: string;
    /** Whether the rule names a directory only (`build/`). */
    directoryOnly: boolean;
    /** Whether the rule starts with `!` and puts a path back (a 取反 rule). */
    negated: boolean;
    /** Whether the pattern carries a wildcard: `*`, `?` or `[...]`. */
    glob: boolean;
    /** Whether the rule is pinned to the directory of the ignore file (a leading `/` or a `/` inside). */
    anchored: boolean;
}

interface FoliaIgnoreRule {
    negated: boolean;
    directoryOnly: boolean;
    matcher: RegExp;
    description: FoliaIgnoreRuleDescription;
}

export interface FoliaIgnoreMatcher {
    isIgnored: (relativePath: string, isDirectory: boolean) => boolean;
    getDecision: (relativePath: string, isDirectory: boolean) => boolean | null;
    ruleCount: number;
}

const normalizePath = (value: string) => value
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+|\/+$/g, '');

const escapeRegexCharacter = (character: string) => (
    /[\\^$.*+?()[\]{}|]/.test(character) ? `\\${character}` : character
);

// Compiles the glob subset used by gitignore for path and basename matching.
const compileGlobBody = (glob: string): string => {
    let result = '';
    for (let index = 0; index < glob.length; index += 1) {
        const character = glob[index];
        if (character === '*') {
            if (glob[index + 1] === '*') {
                index += 1;
                if (glob[index + 1] === '/') {
                    index += 1;
                    result += '(?:.*/)?';
                } else {
                    result += '.*';
                }
            } else {
                result += '[^/]*';
            }
            continue;
        }
        if (character === '?') {
            result += '[^/]';
            continue;
        }
        if (character === '[') {
            const closingIndex = glob.indexOf(']', index + 1);
            if (closingIndex > index + 1) {
                const rawClass = glob.slice(index + 1, closingIndex);
                const normalizedClass = rawClass.startsWith('!')
                    ? `^${rawClass.slice(1)}`
                    : rawClass;
                result += `[${normalizedClass.replace(/\\/g, '\\\\')}]`;
                index = closingIndex;
                continue;
            }
        }
        result += escapeRegexCharacter(character);
    }
    return result;
};

const parseRule = (sourceLine: string, fileLine: number): FoliaIgnoreRule | null => {
    const trimmedSource = sourceLine.replace(/\r$/, '').trim();
    let line = trimmedSource;
    if (!line || line.startsWith('#')) return null;
    const escapedLeadingMarker = line.startsWith('\\#') || line.startsWith('\\!');
    if (escapedLeadingMarker) line = line.slice(1);

    const negated = !escapedLeadingMarker && line.startsWith('!');
    if (negated) line = line.slice(1);
    if (!line) return null;

    const directoryOnly = line.endsWith('/');
    if (directoryOnly) line = line.slice(0, -1);
    const anchored = line.startsWith('/');
    if (anchored) line = line.slice(1);
    const normalizedPattern = normalizePath(line);
    if (!normalizedPattern) return null;

    const patternHasSlash = normalizedPattern.includes('/');
    const body = compileGlobBody(normalizedPattern);
    const matcher = anchored || patternHasSlash
        ? new RegExp(`^${body}$`)
        : new RegExp(`(?:^|/)${body}$`);
    return {
        negated,
        directoryOnly,
        matcher,
        description: {
            text: trimmedSource,
            line: fileLine,
            pattern: normalizedPattern,
            directoryOnly,
            negated,
            glob: normalizedPattern.includes('*') || normalizedPattern.includes('?') || normalizedPattern.includes('['),
            anchored: anchored || patternHasSlash,
        },
    };
};

const parseIgnoreRules = (contents: string): FoliaIgnoreRule[] => contents
    .replace(/^\uFEFF/, '')
    .split('\n')
    .map((sourceLine, index) => parseRule(sourceLine, index + 1))
    .filter((rule): rule is FoliaIgnoreRule => Boolean(rule));

/** The rules of a .foliaignore text, in file order, as the settings page lists them. */
export const describeFoliaIgnoreRules = (contents: string): FoliaIgnoreRuleDescription[] => (
    parseIgnoreRules(contents).map(rule => rule.description)
);

export const createFoliaIgnoreMatcher = (
    contents: string,
    baseDirectory = '',
): FoliaIgnoreMatcher => {
    const rules = parseIgnoreRules(contents);

    const normalizedBaseDirectory = normalizePath(baseDirectory);
    const getDecision = (relativePath: string, isDirectory: boolean): boolean | null => {
        const normalizedPath = normalizePath(relativePath);
        const localPath = normalizedBaseDirectory
            ? normalizedPath.startsWith(`${normalizedBaseDirectory}/`)
                ? normalizedPath.slice(normalizedBaseDirectory.length + 1)
                : normalizedPath === normalizedBaseDirectory ? '' : null
            : normalizedPath;
        if (!localPath) return null;

        let decision: boolean | null = null;
        for (const rule of rules) {
            if (rule.directoryOnly && !isDirectory) continue;
            if (rule.matcher.test(localPath)) decision = !rule.negated;
        }
        return decision;
    };

    return {
        ruleCount: rules.length,
        getDecision,
        isIgnored: (relativePath, isDirectory) => getDecision(relativePath, isDirectory) === true,
    };
};

export const isIgnoredByFoliaMatchers = (
    matchers: readonly FoliaIgnoreMatcher[],
    relativePath: string,
    isDirectory: boolean,
): boolean => {
    let ignored = false;
    for (const matcher of matchers) {
        const decision = matcher.getDecision(relativePath, isDirectory);
        if (decision !== null) ignored = decision;
    }
    return ignored;
};

/**
 * The last rule in `contents` that matched `relativePath` (ignored or negated), or null when no
 * rule matched. Used by read-only diagnostics (the file reconcile panel) that explain *why* a
 * file is ignored without changing how the scanner evaluates rules.
 */
export const findFoliaIgnoreRuleDecision = (
    contents: string,
    baseDirectory: string,
    relativePath: string,
    isDirectory: boolean,
): { ignored: boolean; rule: FoliaIgnoreRuleDescription; } | null => {
    const rules = parseIgnoreRules(contents);
    const normalizedBaseDirectory = normalizePath(baseDirectory);
    const normalizedPath = normalizePath(relativePath);
    const localPath = normalizedBaseDirectory
        ? normalizedPath.startsWith(`${normalizedBaseDirectory}/`)
            ? normalizedPath.slice(normalizedBaseDirectory.length + 1)
            : normalizedPath === normalizedBaseDirectory ? '' : null
        : normalizedPath;
    if (!localPath) return null;

    let decision: { ignored: boolean; rule: FoliaIgnoreRule; } | null = null;
    for (const rule of rules) {
        if (rule.directoryOnly && !isDirectory) continue;
        if (rule.matcher.test(localPath)) decision = { ignored: !rule.negated, rule };
    }
    return decision ? { ignored: decision.ignored, rule: decision.rule.description } : null;
};
