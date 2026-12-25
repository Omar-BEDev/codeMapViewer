import type { NodeKind } from '../shared/protocol';

/** Numeric values matching VS Code's `SymbolKind` enum without importing `vscode`. */
export const VSCODE_SYMBOL_KIND = {
  File: 0,
  Module: 1,
  Namespace: 2,
  Package: 3,
  Class: 4,
  Method: 5,
  Property: 6,
  Field: 7,
  Constructor: 8,
  Enum: 9,
  Interface: 10,
  Function: 11,
  Variable: 12,
  Constant: 13,
  String: 14,
  Number: 15,
  Boolean: 16,
  Array: 17,
  Object: 18,
  Key: 19,
  Null: 20,
  EnumMember: 21,
  Struct: 22,
  Event: 23,
  Operator: 24,
  TypeParameter: 25,
} as const;

export interface PositionLike {
  line: number;
  character: number;
}

export interface RangeLike {
  start: PositionLike;
  end: PositionLike;
}

export interface DocumentSymbolLike {
  name: string;
  detail?: string;
  kind: number;
  range: RangeLike;
  selectionRange: RangeLike;
  children?: ReadonlyArray<DocumentSymbolLike>;
}

export interface SymbolInformationLike {
  name: string;
  kind: number;
  containerName?: string;
  location: {
    uri?: { toString(): string };
    range: RangeLike;
  };
}

export interface MappedSymbol {
  name: string;
  kind: NodeKind;
  line: number;
  character: number;
  detail?: string;
  expandable: boolean;
  /** Depth-first structural children (used for classes/structs/etc. or kept flat with parentKey). */
  children: MappedSymbol[];
}

export type CallableKind = 'function' | 'method' | 'constructor';

export function isCallableKind(kind: NodeKind): kind is CallableKind {
  return kind === 'function' || kind === 'method' || kind === 'constructor';
}

const JS_TS_EXT_RE = /\.(?:[cm]?[jt]sx?)$/i;
const GO_EXT_RE = /\.go$/i;

const JS_ARROW_OR_FN_CONST_RE =
  /(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/;

const GO_FUNC_RECEIVER_RE = /^func\s+(\([^)]+\))\s+([A-Za-z_]\w*)/;
const GO_TYPE_DECL_RE = /^type\s+([A-Za-z_]\w*)\b/;

export function isJsTsFile(filePath: string): boolean {
  return JS_TS_EXT_RE.test(filePath);
}

export function isGoFile(filePath: string): boolean {
  return GO_EXT_RE.test(filePath);
}

/**
 * Formats Go receiver methods nicely (e.g. `(lx *Lexer) next`) using source line
 * or gopls symbol metadata.
 */
export function formatGoSymbolName(
  name: string,
  containerName: string | undefined,
  sourceLine: string | undefined,
): string {
  if (sourceLine) {
    const m = GO_FUNC_RECEIVER_RE.exec(sourceLine.trim());
    if (m) {
      return `${m[1]} ${m[2]}`;
    }
  }
  // If gopls emits `(*Lexer).next` or `(Lexer).next`, normalize neatly to `(*Lexer) next`.
  const dotMatch = /^\(\s*(\*?[^)]+)\s*\)\.([A-Za-z_]\w*)$/.exec(name);
  if (dotMatch) {
    return `(${dotMatch[1].trim()}) ${dotMatch[2]}`;
  }
  // If gopls already formatted as `(lx *Lexer) next`, keep it.
  if (name.startsWith('(') && name.includes(')')) {
    return name;
  }
  if (containerName && !name.includes(containerName)) {
    return `(${containerName}) ${name}`;
  }
  return name;
}

/**
 * Maps a VS Code SymbolKind + optional source line context to our structural NodeKind.
 * Returns `null` for non-structural symbols (fields, local variables, imports, etc.).
 */
export function mapSymbolKind(
  vsKind: number,
  filePath: string,
  sourceLine?: string,
): NodeKind | null {
  switch (vsKind) {
    case VSCODE_SYMBOL_KIND.Function:
      return 'function';
    case VSCODE_SYMBOL_KIND.Method:
      return 'method';
    case VSCODE_SYMBOL_KIND.Constructor:
      return 'constructor';
    case VSCODE_SYMBOL_KIND.Class:
      return 'class';
    case VSCODE_SYMBOL_KIND.Struct:
      return 'struct';
    case VSCODE_SYMBOL_KIND.Interface:
      return 'interface';
    case VSCODE_SYMBOL_KIND.Enum:
      return 'enum';
    case VSCODE_SYMBOL_KIND.TypeParameter:
      return 'type';
    case VSCODE_SYMBOL_KIND.Variable:
    case VSCODE_SYMBOL_KIND.Constant: {
      if (sourceLine && isJsTsFile(filePath) && JS_ARROW_OR_FN_CONST_RE.test(sourceLine)) {
        return 'function';
      }
      if (sourceLine && isGoFile(filePath) && GO_TYPE_DECL_RE.test(sourceLine.trim())) {
        return 'type';
      }
      return null;
    }
    case VSCODE_SYMBOL_KIND.Object: {
      if (sourceLine && isGoFile(filePath) && GO_TYPE_DECL_RE.test(sourceLine.trim())) {
        return 'type';
      }
      return null;
    }
    default:
      return null;
  }
}

function getSourceLine(lines: string[] | undefined, lineIndex: number): string | undefined {
  if (!lines || lineIndex < 0 || lineIndex >= lines.length) {
    return undefined;
  }
  return lines[lineIndex];
}

function isDocumentSymbol(
  entry: DocumentSymbolLike | SymbolInformationLike,
): entry is DocumentSymbolLike {
  return 'selectionRange' in entry && 'range' in entry;
}

function normalizeSymbolName(
  rawName: string,
  mappedKind: NodeKind,
  filePath: string,
  containerName: string | undefined,
  sourceLine: string | undefined,
): string {
  if (isGoFile(filePath) && mappedKind === 'method') {
    return formatGoSymbolName(rawName, containerName, sourceLine);
  }
  if (isGoFile(filePath) && sourceLine) {
    const typeMatch = GO_TYPE_DECL_RE.exec(sourceLine.trim());
    if (typeMatch && (mappedKind === 'type' || mappedKind === 'struct' || mappedKind === 'interface')) {
      return typeMatch[1];
    }
  }
  return rawName;
}

/**
 * Recursively maps hierarchical `DocumentSymbol[]` into structural `MappedSymbol[]`,
 * preserving source order and skipping non-structural leaf noise while still
 * visiting children inside container symbols.
 */
function mapDocumentSymbolList(
  symbols: ReadonlyArray<DocumentSymbolLike>,
  filePath: string,
  sourceLines: string[] | undefined,
  containerName?: string,
): MappedSymbol[] {
  const result: MappedSymbol[] = [];

  for (const sym of symbols) {
    const line = sym.selectionRange?.start?.line ?? sym.range.start.line;
    const character = sym.selectionRange?.start?.character ?? sym.range.start.character;
    const sourceLine = getSourceLine(sourceLines, sym.range.start.line) ?? getSourceLine(sourceLines, line);
    const mappedKind = mapSymbolKind(sym.kind, filePath, sourceLine);

    const mappedChildren = sym.children?.length
      ? mapDocumentSymbolList(sym.children, filePath, sourceLines, sym.name)
      : [];

    if (!mappedKind) {
      // Container like Namespace/Module/Variable with nested structural symbols: hoist them.
      if (mappedChildren.length > 0) {
        result.push(...mappedChildren);
      }
      continue;
    }

    const displayName = normalizeSymbolName(sym.name, mappedKind, filePath, containerName, sourceLine);
    result.push({
      name: displayName,
      kind: mappedKind,
      line,
      character,
      detail: sym.detail?.trim() || undefined,
      expandable: isCallableKind(mappedKind) || mappedChildren.length > 0,
      children: mappedChildren,
    });
  }

  return result;
}

/**
 * Maps flat `SymbolInformation[]` results into structural `MappedSymbol[]`.
 */
function mapSymbolInformationList(
  symbols: ReadonlyArray<SymbolInformationLike>,
  filePath: string,
  sourceLines: string[] | undefined,
): MappedSymbol[] {
  const result: MappedSymbol[] = [];

  for (const sym of symbols) {
    const line = sym.location.range.start.line;
    const character = sym.location.range.start.character;
    const sourceLine = getSourceLine(sourceLines, line);
    const mappedKind = mapSymbolKind(sym.kind, filePath, sourceLine);
    if (!mappedKind) {
      continue;
    }

    const displayName = normalizeSymbolName(
      sym.name,
      mappedKind,
      filePath,
      sym.containerName,
      sourceLine,
    );
    result.push({
      name: displayName,
      kind: mappedKind,
      line,
      character,
      detail: sym.containerName?.trim() || undefined,
      expandable: isCallableKind(mappedKind),
      children: [],
    });
  }

  return result;
}

/**
 * Maps raw VS Code document symbol provider results (either hierarchical
 * `DocumentSymbol[]` or flat `SymbolInformation[]`) into structural symbols
 * sorted by source position (top-to-bottom).
 */
export function mapProviderSymbols(
  rawSymbols: ReadonlyArray<DocumentSymbolLike | SymbolInformationLike> | undefined | null,
  filePath: string,
  sourceText?: string,
): MappedSymbol[] {
  if (!rawSymbols || rawSymbols.length === 0) {
    return [];
  }
  const sourceLines = sourceText ? sourceText.split(/\r?\n/) : undefined;

  const first = rawSymbols[0];
  const mapped = isDocumentSymbol(first)
    ? mapDocumentSymbolList(rawSymbols as ReadonlyArray<DocumentSymbolLike>, filePath, sourceLines)
    : mapSymbolInformationList(
        rawSymbols as ReadonlyArray<SymbolInformationLike>,
        filePath,
        sourceLines,
      );

  const sortRecursive = (list: MappedSymbol[]): MappedSymbol[] =>
    list
      .sort((a, b) => a.line - b.line || a.character - b.character)
      .map((item) => ({
        ...item,
        children: sortRecursive(item.children),
      }));

  return sortRecursive(mapped);
}

/**
 * Flattens mapped structural symbols into a parent-ordered list of nodes for the graph.
 * Container children (e.g., class methods) stay directly attached to the file or container;
 * here we attach children directly to their enclosing container when present, preserving
 * top-to-bottom source order.
 */
export function flattenSymbolsForFile(
  symbols: ReadonlyArray<MappedSymbol>,
  fileId: string,
): Array<{
  id: string;
  parentId: string;
  symbol: MappedSymbol;
}> {
  const out: Array<{ id: string; parentId: string; symbol: MappedSymbol }> = [];
  const usedIds = new Map<string, number>();

  const nextId = (line: number, character: number, name: string): string => {
    const base = `${fileId}#sym:${line}:${character}:${encodeURIComponent(name)}`;
    const count = usedIds.get(base) ?? 0;
    usedIds.set(base, count + 1);
    return count === 0 ? base : `${base}:${count}`;
  };

  const visit = (list: ReadonlyArray<MappedSymbol>, parentId: string) => {
    for (const sym of list) {
      const id = nextId(sym.line, sym.character, sym.name);
      out.push({ id, parentId, symbol: sym });
      if (sym.children.length > 0) {
        visit(sym.children, id);
      }
    }
  };

  visit(symbols, fileId);
  return out;
}
