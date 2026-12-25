import type {
  DependencyEcosystem,
  DependencyEntry,
  DependencyScope,
} from '../shared/protocol';

export interface ManifestParser {
  readonly ecosystem: DependencyEcosystem;
  matches(fileName: string): boolean;
  parse(content: string, manifestPath: string): DependencyEntry[];
}

export const packageJsonParser: ManifestParser = {
  ecosystem: 'npm',
  matches(fileName: string): boolean {
    return fileName === 'package.json';
  },
  parse(content: string, manifestPath: string): DependencyEntry[] {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      return [];
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return [];
    }
    const obj = parsed as Record<string, unknown>;
    const sections: Array<[string, DependencyScope]> = [
      ['dependencies', 'prod'],
      ['devDependencies', 'dev'],
      ['peerDependencies', 'peer'],
    ];

    const entries: DependencyEntry[] = [];
    for (const [field, scope] of sections) {
      const map = obj[field];
      if (!map || typeof map !== 'object' || Array.isArray(map)) {
        continue;
      }
      for (const [name, version] of Object.entries(map as Record<string, unknown>)) {
        if (typeof version !== 'string') {
          continue;
        }
        entries.push({
          name,
          version: version.trim() || '*',
          scope,
          manifestPath,
          ecosystem: 'npm',
        });
      }
    }
    return entries;
  },
};

export const goModParser: ManifestParser = {
  ecosystem: 'go',
  matches(fileName: string): boolean {
    return fileName === 'go.mod';
  },
  parse(content: string, manifestPath: string): DependencyEntry[] {
    const entries: DependencyEntry[] = [];
    const lines = content.split(/\r?\n/);
    let inRequireBlock = false;

    const parseRequireSpec = (spec: string): DependencyEntry | null => {
      const commentIdx = spec.indexOf('//');
      const comment = commentIdx !== -1 ? spec.slice(commentIdx + 2).trim() : '';
      const body = (commentIdx !== -1 ? spec.slice(0, commentIdx) : spec).trim();
      if (!body) {
        return null;
      }
      const parts = body.split(/\s+/);
      if (parts.length < 2) {
        return null;
      }
      const scope: DependencyScope = /\bindirect\b/i.test(comment) ? 'indirect' : 'prod';
      return {
        name: parts[0],
        version: parts[1],
        scope,
        manifestPath,
        ecosystem: 'go',
      };
    };

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('//')) {
        continue;
      }
      if (inRequireBlock) {
        if (trimmed === ')') {
          inRequireBlock = false;
          continue;
        }
        const entry = parseRequireSpec(trimmed);
        if (entry) {
          entries.push(entry);
        }
        continue;
      }
      if (/^require\s*\($/.test(trimmed)) {
        inRequireBlock = true;
        continue;
      }
      const singleMatch = /^require\s+(.+)$/.exec(trimmed);
      if (singleMatch) {
        const entry = parseRequireSpec(singleMatch[1]);
        if (entry) {
          entries.push(entry);
        }
      }
    }

    return entries;
  },
};

export const requirementsTxtParser: ManifestParser = {
  ecosystem: 'python',
  matches(fileName: string): boolean {
    return /^requirements.*\.txt$/i.test(fileName);
  },
  parse(content: string, manifestPath: string): DependencyEntry[] {
    const entries: DependencyEntry[] = [];
    const lines = content.split(/\r?\n/);

    for (const rawLine of lines) {
      const commentIdx = rawLine.indexOf('#');
      const withoutComment = (commentIdx !== -1 ? rawLine.slice(0, commentIdx) : rawLine).trim();
      if (!withoutComment || withoutComment.startsWith('-')) {
        continue;
      }
      // Strip environment markers like `; python_version < "3.11"`.
      const semiIdx = withoutComment.indexOf(';');
      const spec = (semiIdx !== -1 ? withoutComment.slice(0, semiIdx) : withoutComment).trim();
      if (!spec) {
        continue;
      }

      const match = /^([A-Za-z0-9_.-]+(?:\[[^\]]+\])?)\s*(.*)$/.exec(spec);
      if (!match) {
        continue;
      }
      entries.push({
        name: match[1],
        version: match[2].trim() || '*',
        scope: 'prod',
        manifestPath,
        ecosystem: 'python',
      });
    }

    return entries;
  },
};

export const DEFAULT_MANIFEST_PARSERS: ReadonlyArray<ManifestParser> = [
  packageJsonParser,
  goModParser,
  requirementsTxtParser,
];

export function parseManifestFile(
  fileName: string,
  content: string,
  manifestPath: string,
  parsers: ReadonlyArray<ManifestParser> = DEFAULT_MANIFEST_PARSERS,
): DependencyEntry[] | null {
  for (const parser of parsers) {
    if (parser.matches(fileName)) {
      return parser.parse(content, manifestPath);
    }
  }
  return null;
}

/**
 * Matches a lightweight source-line usage for a given package name and ecosystem.
 */
export function lineUsesPackage(
  line: string,
  packageName: string,
  ecosystem: DependencyEcosystem,
): boolean {
  if (!line.includes(packageName)) {
    return false;
  }
  if (ecosystem === 'npm') {
    const escaped = packageName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:from|require\\s*\\(|import\\s*\\()\\s*['"]${escaped}(?:/|['"])`).test(line);
  }
  if (ecosystem === 'go') {
    const escaped = packageName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`["']${escaped}(?:/|["'])`).test(line);
  }
  // Python: `import pkg` or `from pkg import ...` (strip extras like `pkg[extra]`).
  const baseName = packageName.replace(/\[[^\]]+\]$/, '').replace(/-/g, '[_-]');
  return new RegExp(`^\\s*(?:import|from)\\s+${baseName}(?:\\.|\\s|$)`).test(line);
}
