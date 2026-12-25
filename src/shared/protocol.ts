export type NodeKind =
  | 'dir'
  | 'file'
  | 'function'
  | 'method'
  | 'constructor'
  | 'class'
  | 'struct'
  | 'interface'
  | 'enum'
  | 'type'
  | 'external'
  | 'circular';

export type CallDirection = 'outgoing' | 'incoming';

export type DependencyScope = 'prod' | 'dev' | 'peer' | 'indirect';
export type DependencyEcosystem = 'npm' | 'go' | 'python';

export interface DependencyEntry {
  name: string;
  version: string;
  scope: DependencyScope;
  manifestPath: string;
  ecosystem: DependencyEcosystem;
}

export interface DependencyUsage {
  fileId: string;
  relativePath: string;
  line: number;
  preview: string;
}

export interface SymbolLocation {
  fileId: string;
  line: number;
  character: number;
}

export interface TreeNodeItem {
  id: string;
  name: string;
  kind: NodeKind;
  parentId: string | null;
  relativePath: string;
  expandable: boolean;
  /** File ID containing the symbol or representing the file itself. */
  fileId?: string;
  /** 0-based line and character for jump-to-code. */
  line?: number;
  character?: number;
  /** Short detail/signature for symbols. */
  detail?: string;
  /** Extracted doc comment / docstring (truncated). */
  docComment?: string;
  /** True when the entry is a symlinked directory treated as a leaf. */
  isSymlink?: boolean;
  /** True for external call targets outside workspace or inside package dirs. */
  isExternal?: boolean;
  /** Package name for external calls. */
  packageName?: string;
  /** True for circular call references. */
  isCircular?: boolean;
  /** Edge label when a call crosses into another file. */
  edgeLabel?: string;
  /** Canonical key for cycle detection: `${fileId}:${line}:${character}`. */
  canonicalKey?: string;
  /** Non-fatal notice shown in tooltip when empty / unavailable. */
  notice?: string;
}

export type WebviewMessage =
  | { type: 'ready' }
  | { type: 'expandDir'; id: string }
  | { type: 'expandFile'; id: string }
  | {
      type: 'expandCall';
      id: string;
      fileId: string;
      line: number;
      character: number;
      direction: CallDirection;
      ancestorKeys: string[];
    }
  | { type: 'openTarget'; fileId: string; line?: number; character?: number }
  | { type: 'loadDependencies' }
  | { type: 'findDependencyUsages'; name: string; ecosystem: DependencyEcosystem };

export type HostMessage =
  | { type: 'init'; roots: TreeNodeItem[]; notice?: string }
  | { type: 'dirChildren'; parentId: string; children: TreeNodeItem[]; notice?: string }
  | { type: 'fileSymbols'; parentId: string; children: TreeNodeItem[]; notice?: string }
  | {
      type: 'callChildren';
      parentId: string;
      direction: CallDirection;
      children: TreeNodeItem[];
      notice?: string;
    }
  | { type: 'dependencies'; entries: DependencyEntry[]; notice?: string }
  | { type: 'dependencyUsages'; name: string; usages: DependencyUsage[]; notice?: string }
  | { type: 'error'; message: string; nodeId?: string };

export interface ParsedNodeId {
  rootIndex: number;
  relativePath: string;
}

const ROOT_INDEX_RE = /^(0|[1-9]\d*)$/;

/**
 * Checks whether a relative POSIX path is safe (no traversal, no backslashes,
 * no empty/dot segments, no leading/trailing slash, no null bytes).
 * An empty string is allowed to represent a workspace root.
 */
export function isSafeRelativePosixPath(relPath: string): boolean {
  if (relPath === '') {
    return true;
  }
  if (relPath.includes('\0') || relPath.includes('\\')) {
    return false;
  }
  if (relPath.startsWith('/') || relPath.endsWith('/')) {
    return false;
  }
  const segments = relPath.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      return false;
    }
  }
  return true;
}

/**
 * Strictly parses a workspace-scoped node ID of the form `<rootIndex>:<relative/posix/path>`.
 * Returns `null` if malformed or containing path traversal attempts.
 */
export function parseNodeId(id: string): ParsedNodeId | null {
  if (typeof id !== 'string' || id.length === 0 || id.length > 4096) {
    return null;
  }
  const colonIdx = id.indexOf(':');
  if (colonIdx <= 0) {
    return null;
  }
  const rootPart = id.slice(0, colonIdx);
  if (!ROOT_INDEX_RE.test(rootPart)) {
    return null;
  }
  const rootIndex = Number(rootPart);
  if (!Number.isSafeInteger(rootIndex) || rootIndex < 0) {
    return null;
  }
  const relativePath = id.slice(colonIdx + 1);
  if (!isSafeRelativePosixPath(relativePath)) {
    return null;
  }
  return { rootIndex, relativePath };
}

export function formatNodeId(rootIndex: number, relativePath: string): string {
  if (!Number.isSafeInteger(rootIndex) || rootIndex < 0) {
    throw new Error(`Invalid rootIndex: ${rootIndex}`);
  }
  if (!isSafeRelativePosixPath(relativePath)) {
    throw new Error(`Unsafe relative path: ${relativePath}`);
  }
  return `${rootIndex}:${relativePath}`;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Runtime validator for every incoming message from the webview.
 */
export function isWebviewMessage(value: unknown): value is WebviewMessage {
  if (!isPlainObject(value) || typeof value.type !== 'string') {
    return false;
  }
  switch (value.type) {
    case 'ready':
      return true;
    case 'expandDir':
    case 'expandFile':
      return typeof value.id === 'string' && parseNodeId(value.id) !== null;
    case 'expandCall': {
      if (typeof value.id !== 'string' || value.id.length === 0 || value.id.length > 4096) {
        return false;
      }
      if (typeof value.fileId !== 'string' || parseNodeId(value.fileId) === null) {
        return false;
      }
      const validLine =
        typeof value.line === 'number' && Number.isInteger(value.line) && value.line >= 0;
      const validChar =
        typeof value.character === 'number' && Number.isInteger(value.character) && value.character >= 0;
      const validDir = value.direction === 'outgoing' || value.direction === 'incoming';
      const validAncestors =
        Array.isArray(value.ancestorKeys) &&
        value.ancestorKeys.length <= 200 &&
        value.ancestorKeys.every((k) => typeof k === 'string' && k.length <= 4096);
      return validLine && validChar && validDir && validAncestors;
    }
    case 'openTarget': {
      if (typeof value.fileId !== 'string' || parseNodeId(value.fileId) === null) {
        return false;
      }
      const validLine =
        value.line === undefined ||
        (typeof value.line === 'number' && Number.isInteger(value.line) && value.line >= 0);
      const validChar =
        value.character === undefined ||
        (typeof value.character === 'number' && Number.isInteger(value.character) && value.character >= 0);
      return validLine && validChar;
    }
    case 'loadDependencies':
      return true;
    case 'findDependencyUsages':
      return (
        typeof value.name === 'string' &&
        value.name.trim().length > 0 &&
        value.name.length <= 256 &&
        (value.ecosystem === 'npm' || value.ecosystem === 'go' || value.ecosystem === 'python')
      );
    default:
      return false;
  }
}
