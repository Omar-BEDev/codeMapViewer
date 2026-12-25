import { isSafeRelativePosixPath } from '../shared/protocol';

const EXTERNAL_PACKAGE_DIRS = new Set<string>([
  'node_modules',
  'vendor',
  '.venv',
  'venv',
  '__pycache__',
  'dist',
  'build',
]);

export interface WorkspaceRootPath {
  rootIndex: number;
  fsPath: string;
}

export type CallTargetClassification =
  | {
      isExternal: false;
      rootIndex: number;
      relativePath: string;
    }
  | {
      isExternal: true;
      packageName: string;
    };

export function normalizePosix(inputPath: string): string {
  return inputPath.replace(/\\/g, '/').replace(/\/+/g, '/');
}

function stripTrailingSlash(p: string): string {
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

function isCaseInsensitiveFs(p: string): boolean {
  // Windows drive-letter paths (e.g. C:/...) are case-insensitive.
  return /^[A-Za-z]:\//.test(p);
}

function comparePathForPrefix(p: string, root: string): string | null {
  const normP = normalizePosix(p);
  const normR = stripTrailingSlash(normalizePosix(root));
  const ci = isCaseInsensitiveFs(normR);
  const cmpP = ci ? normP.toLowerCase() : normP;
  const cmpR = ci ? normR.toLowerCase() : normR;

  if (cmpP === cmpR) {
    return '';
  }
  const prefix = normR.endsWith('/') ? cmpR : `${cmpR}/`;
  if (!cmpP.startsWith(prefix)) {
    return null;
  }
  return normP.slice(prefix.length);
}

/**
 * Extracts a clean, best-effort package name for external call targets
 * (JS/TS node_modules, Go mod/stdlib, Python site-packages/stdlib, or fallback).
 */
export function extractExternalPackageName(
  fsPath: string,
  containerName?: string,
): string {
  const norm = normalizePosix(fsPath);

  // 1. JS/TS: path after the last `/node_modules/`
  const nmIdx = norm.lastIndexOf('/node_modules/');
  if (nmIdx !== -1) {
    const after = norm.slice(nmIdx + '/node_modules/'.length);
    const parts = after.split('/').filter(Boolean);
    if (parts.length > 0) {
      if (parts[0].startsWith('@') && parts.length > 1) {
        return `${parts[0]}/${parts[1]}`;
      }
      return parts[0];
    }
  }

  // 2. Go module cache: `/pkg/mod/<module>@<version>/...`
  const goModIdx = norm.lastIndexOf('/pkg/mod/');
  if (goModIdx !== -1) {
    const after = norm.slice(goModIdx + '/pkg/mod/'.length);
    const atIdx = after.indexOf('@');
    if (atIdx > 0) {
      return after.slice(0, atIdx);
    }
    const parts = after.split('/').filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0]}/${parts[1]}`;
    }
  }

  // 3. Go stdlib: `/go/src/<pkg>/file.go` or `/usr/local/go/src/<pkg>/file.go`
  const goSrcMatch = /\/go\/src\/(.+?)\/[^/]+\.go$/i.exec(norm);
  if (goSrcMatch) {
    return goSrcMatch[1];
  }

  // 4. Python site-packages / dist-packages
  const pyPkgMatch = /\/(?:site-packages|dist-packages)\/([^/]+)/i.exec(norm);
  if (pyPkgMatch) {
    return pyPkgMatch[1].replace(/\.pyi?$/i, '');
  }

  // 5. Python stdlib: `/lib/python3.x/<module>`
  const pyStdMatch = /\/lib\/python\d+\.\d+\/([^/]+)/i.exec(norm);
  if (pyStdMatch) {
    return pyStdMatch[1].replace(/\.pyi?$/i, '');
  }

  // 6. Vendor or other skipped package dir
  for (const dir of EXTERNAL_PACKAGE_DIRS) {
    const marker = `/${dir}/`;
    const idx = norm.lastIndexOf(marker);
    if (idx !== -1) {
      const firstSeg = norm.slice(idx + marker.length).split('/')[0];
      if (firstSeg) {
        return firstSeg;
      }
    }
  }

  // 7. Fallback to containerName or parent directory name.
  if (containerName && containerName.trim().length > 0) {
    return containerName.trim();
  }
  const parts = norm.split('/').filter(Boolean);
  if (parts.length >= 2) {
    return parts[parts.length - 2];
  }
  return 'external';
}

/**
 * Classifies a call target path as internal (inside a workspace root and not
 * inside a skipped package dir) or external (outside workspace or inside a skipped dir).
 */
export function classifyCallTarget(
  targetFsPath: string,
  workspaceRoots: ReadonlyArray<WorkspaceRootPath>,
  containerName?: string,
): CallTargetClassification {
  for (const root of workspaceRoots) {
    const rel = comparePathForPrefix(targetFsPath, root.fsPath);
    if (rel === null) {
      continue;
    }
    if (!isSafeRelativePosixPath(rel)) {
      return {
        isExternal: true,
        packageName: extractExternalPackageName(targetFsPath, containerName),
      };
    }
    const segments = rel.split('/').filter(Boolean);
    // Check directory segments (exclude filename itself so a file named `build` is still internal).
    const dirSegments = segments.length > 1 ? segments.slice(0, -1) : [];
    const inSkippedDir = dirSegments.some((seg) => EXTERNAL_PACKAGE_DIRS.has(seg));
    if (inSkippedDir) {
      return {
        isExternal: true,
        packageName: extractExternalPackageName(targetFsPath, containerName),
      };
    }
    return {
      isExternal: false,
      rootIndex: root.rootIndex,
      relativePath: rel,
    };
  }

  return {
    isExternal: true,
    packageName: extractExternalPackageName(targetFsPath, containerName),
  };
}

export function getBasename(relPath: string): string {
  const norm = normalizePosix(relPath);
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? norm : norm.slice(idx + 1);
}

export interface RawResolvedTarget {
  name: string;
  isExternal: boolean;
  canonicalKey: string;
  fileId?: string;
  relativePath?: string;
  line?: number;
  character?: number;
  packageName?: string;
}

export interface ClassifiedCallTarget<T extends RawResolvedTarget> {
  target: T;
  isCircular: boolean;
}

/**
 * Deduplicates sibling call targets and flags any target whose canonical key
 * already appears in the ancestor chain (or equals the parent node itself).
 */
export function resolveCyclesAndDedupe<T extends RawResolvedTarget>(
  parentCanonicalKey: string,
  ancestorKeys: ReadonlyArray<string>,
  targets: ReadonlyArray<T>,
): ClassifiedCallTarget<T>[] {
  const ancestorSet = new Set<string>(ancestorKeys);
  ancestorSet.add(parentCanonicalKey);

  const seenSiblings = new Set<string>();
  const output: ClassifiedCallTarget<T>[] = [];

  for (const target of targets) {
    const dedupeKey = target.isExternal
      ? `ext:${target.packageName ?? 'external'}::${target.name}`
      : `int:${target.canonicalKey}`;

    if (seenSiblings.has(dedupeKey)) {
      continue;
    }
    seenSiblings.add(dedupeKey);

    const isCircular = !target.isExternal && ancestorSet.has(target.canonicalKey);
    output.push({ target, isCircular });
  }

  return output;
}
