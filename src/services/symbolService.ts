import * as vscode from 'vscode';
import type { TreeNodeItem } from '../shared/protocol';
import { extractDocComment } from './commentExtractor';
import {
  flattenSymbolsForFile,
  isCallableKind,
  mapProviderSymbols,
  type DocumentSymbolLike,
  type SymbolInformationLike,
} from './symbolMapper';
import { WorkspaceScanner } from './workspaceScanner';

export function buildCanonicalKey(fileId: string, line: number, character: number): string {
  return `${fileId}:${line}:${character}`;
}

export class SymbolService {
  constructor(private readonly scanner: WorkspaceScanner) {}

  async getSymbolsForFile(fileId: string): Promise<{ children: TreeNodeItem[]; notice?: string }> {
    const resolved = this.scanner.resolveNodeUri(fileId);
    if (!resolved) {
      throw new Error(`Invalid file ID: ${fileId}`);
    }

    let document: vscode.TextDocument;
    try {
      document = await vscode.workspace.openTextDocument(resolved.uri);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        children: [],
        notice: `Unable to open file for symbols: ${message}`,
      };
    }

    let rawSymbols: ReadonlyArray<vscode.DocumentSymbol | vscode.SymbolInformation> | undefined;
    try {
      rawSymbols = await vscode.commands.executeCommand<
        Array<vscode.DocumentSymbol | vscode.SymbolInformation> | undefined
      >('vscode.executeDocumentSymbolProvider', resolved.uri);
    } catch {
      return {
        children: [],
        notice: 'No symbol provider is available for this file yet (language server may still be starting).',
      };
    }

    if (!rawSymbols || rawSymbols.length === 0) {
      return {
        children: [],
        notice: 'No symbols returned (language server may be inactive or still indexing).',
      };
    }

    const sourceText = document.getText();
    const mapped = mapProviderSymbols(
      rawSymbols as ReadonlyArray<DocumentSymbolLike | SymbolInformationLike>,
      resolved.relativePath,
      sourceText,
    );

    if (mapped.length === 0) {
      return {
        children: [],
        notice: 'No structural symbols (functions, methods, classes, types) found in this file.',
      };
    }

    const flattened = flattenSymbolsForFile(mapped, fileId);
    const children: TreeNodeItem[] = flattened.map(({ id, parentId, symbol }) => ({
      id,
      name: symbol.name,
      kind: symbol.kind,
      parentId,
      relativePath: resolved.relativePath,
      fileId,
      line: symbol.line,
      character: symbol.character,
      detail: symbol.detail,
      docComment: extractDocComment(sourceText, symbol.line, document.languageId || resolved.relativePath),
      expandable: isCallableKind(symbol.kind) || symbol.children.length > 0,
      canonicalKey: buildCanonicalKey(fileId, symbol.line, symbol.character),
    }));

    return { children };
  }

  async openFileAtPosition(
    fileId: string,
    panelViewColumn: vscode.ViewColumn | undefined,
    line?: number,
    character?: number,
  ): Promise<void> {
    const resolved = this.scanner.resolveNodeUri(fileId);
    if (!resolved) {
      throw new Error(`Invalid file ID: ${fileId}`);
    }

    const targetColumn =
      panelViewColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One;

    const document = await vscode.workspace.openTextDocument(resolved.uri);
    const safeLine = line !== undefined ? Math.min(Math.max(0, line), Math.max(0, document.lineCount - 1)) : 0;
    const lineLen = document.lineAt(safeLine).text.length;
    const safeChar = character !== undefined ? Math.min(Math.max(0, character), lineLen) : 0;
    const position = new vscode.Position(safeLine, safeChar);
    const selection = new vscode.Selection(position, position);

    const editor = await vscode.window.showTextDocument(document, {
      viewColumn: targetColumn,
      preview: false,
      selection,
    });
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }
}
