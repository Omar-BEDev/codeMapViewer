import ignore, { type Ignore } from 'ignore';

export const ALWAYS_SKIPPED_DIRS = new Set<string>([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '__pycache__',
  'venv',
  '.venv',
  'target',
  'vendor',
]);

export interface GitignoreEntry {
  /** POSIX path relative to workspace root; empty string for root `.gitignore`. */
  dirRelPath: string;
  content: string;
}

export interface IgnoreMatcher {
  isIgnored(relPath: string, isDir: boolean): boolean;
}

export interface FsEntryClassification {
  kind: 'dir' | 'file';
  isSymlink: boolean;
  expandable: boolean;
}

export interface FileTypeLike {
  File: number;
  Directory: number;
  SymbolicLink: number;
}

export const FILE_TYPE_BITS: FileTypeLike = {
  File: 1,
  Directory: 2,
  SymbolicLink: 64,
};

export function isSkippedDirName(name: string): boolean {
  return ALWAYS_SKIPPED_DIRS.has(name);
}

/**
 * Builds a nested `.gitignore` matcher where deeper `.gitignore` files
 * override parent rules (including `!unignore` negations).
 */
export function createIgnoreMatcher(chain: ReadonlyArray<GitignoreEntry>): IgnoreMatcher {
  const compiled: Array<{ dirRelPath: string; matcher: Ignore }> = chain
    .filter((entry) => entry.content.trim().length > 0)
    .sort((a, b) => a.dirRelPath.length - b.dirRelPath.length)
    .map((entry) => {
      const matcher = ignore().add(entry.content);
      return { dirRelPath: entry.dirRelPath, matcher };
    });

  return {
    isIgnored(relPath: string, isDir: boolean): boolean {
      let ignored = false;
      const normalized = relPath.replace(/^\/+|\/+$/g, '');
      if (!normalized) {
        return false;
      }

      for (const level of compiled) {
        let localRel: string;
        if (level.dirRelPath === '') {
          localRel = normalized;
        } else {
          const prefix = `${level.dirRelPath}/`;
          if (!normalized.startsWith(prefix)) {
            continue;
          }
          localRel = normalized.slice(prefix.length);
        }

        if (!localRel) {
          continue;
        }

        const candidate = isDir ? `${localRel}/` : localRel;
        const result = level.matcher.test(candidate);
        if (result.ignored) {
          ignored = true;
        } else if (result.unignored) {
          ignored = false;
        }
      }

      return ignored;
    },
  };
}

/**
 * Classifies a VS Code FileType bitmask safely.
 * Strictly requires `type === Directory` so symlinked directories are treated
 * as non-expandable leaves and can never escape the workspace root.
 */
export function classifyFsEntry(
  fileType: number,
  bits: FileTypeLike = FILE_TYPE_BITS,
): FsEntryClassification | null {
  const isSymlink = (fileType & bits.SymbolicLink) !== 0;

  if (fileType === bits.Directory) {
    return { kind: 'dir', isSymlink: false, expandable: true };
  }
  if (isSymlink && (fileType & bits.Directory) !== 0) {
    // Treat symlinked directory as a non-expandable leaf.
    return { kind: 'file', isSymlink: true, expandable: false };
  }
  if ((fileType & bits.File) !== 0) {
    return { kind: 'file', isSymlink, expandable: true };
  }
  return null;
}

/**
 * Sorts folders before files, then alphabetically (case-insensitive with deterministic tie-breaker).
 */
export function sortEntries<T extends { name: string; kind: 'dir' | 'file' }>(entries: T[]): T[] {
  return [...entries].sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === 'dir' ? -1 : 1;
    }
    const lowerCmp = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    if (lowerCmp !== 0) {
      return lowerCmp;
    }
    return a.name.localeCompare(b.name);
  });
}

/**
 * Filters directory entries using ALWAYS_SKIPPED_DIRS (for real directories only),
 * symlink safety, nested `.gitignore` rules, and sorts folders-first alphabetically.
 */
export function filterAndSortDirEntries(
  parentRelPath: string,
  rawEntries: ReadonlyArray<[string, number]>,
  matcher: IgnoreMatcher,
  bits: FileTypeLike = FILE_TYPE_BITS,
): Array<{
  name: string;
  relativePath: string;
  kind: 'dir' | 'file';
  isSymlink: boolean;
  expandable: boolean;
}> {
  const kept: Array<{
    name: string;
    relativePath: string;
    kind: 'dir' | 'file';
    isSymlink: boolean;
    expandable: boolean;
  }> = [];

  for (const [name, fileType] of rawEntries) {
    if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
      continue;
    }
    const classified = classifyFsEntry(fileType, bits);
    if (!classified) {
      continue;
    }
    if (classified.kind === 'dir' && isSkippedDirName(name)) {
      continue;
    }

    const relativePath = parentRelPath ? `${parentRelPath}/${name}` : name;
    if (matcher.isIgnored(relativePath, classified.kind === 'dir')) {
      continue;
    }

    kept.push({
      name,
      relativePath,
      kind: classified.kind,
      isSymlink: classified.isSymlink,
      expandable: classified.expandable,
    });
  }

  return sortEntries(kept);
}

/**
 * Returns ancestor directory relative paths from root (`""`) down to `dirRelPath`.
 */
export function getAncestorDirPaths(dirRelPath: string): string[] {
  const result = [''];
  if (!dirRelPath) {
    return result;
  }
  const parts = dirRelPath.split('/');
  let current = '';
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    result.push(current);
  }
  return result;
}
