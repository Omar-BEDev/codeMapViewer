import * as vscode from 'vscode';
import {
  formatNodeId,
  type CallDirection,
  type TreeNodeItem,
} from '../shared/protocol';
import {
  classifyCallTarget,
  getBasename,
  resolveCyclesAndDedupe,
  type RawResolvedTarget,
  type WorkspaceRootPath,
} from './callServiceCore';
import { extractDocComment } from './commentExtractor';
import { buildCanonicalKey } from './symbolService';
import { WorkspaceScanner } from './workspaceScanner';

export class CallService {
  constructor(private readonly scanner: WorkspaceScanner) {}

  async expandCalls(
    parentId: string,
    fileId: string,
    line: number,
    character: number,
    direction: CallDirection,
    ancestorKeys: ReadonlyArray<string>,
  ): Promise<{ children: TreeNodeItem[]; notice?: string }> {
    const resolved = this.scanner.resolveNodeUri(fileId);
    if (!resolved) {
      throw new Error(`Invalid file ID: ${fileId}`);
    }

    const position = new vscode.Position(line, character);
    let items: vscode.CallHierarchyItem[] | undefined;
    try {
      items = await vscode.commands.executeCommand<vscode.CallHierarchyItem[]>(
        'vscode.prepareCallHierarchy',
        resolved.uri,
        position,
      );
    } catch {
      return {
        children: [],
        notice: 'Call hierarchy is not available for this language server yet.',
      };
    }

    if (!items || items.length === 0) {
      return {
        children: [],
        notice: 'No call hierarchy item found at this symbol (language server may be inactive or still indexing).',
      };
    }

    const rootItem = items[0];
    let rawCalls: Array<vscode.CallHierarchyOutgoingCall | vscode.CallHierarchyIncomingCall> | undefined;
    const providerCmd =
      direction === 'outgoing'
        ? 'vscode.provideOutgoingCalls'
        : 'vscode.provideIncomingCalls';

    try {
      rawCalls = await vscode.commands.executeCommand<
        Array<vscode.CallHierarchyOutgoingCall | vscode.CallHierarchyIncomingCall>
      >(providerCmd, rootItem);
    } catch {
      return {
        children: [],
        notice: `Unable to load ${direction} calls from the language server.`,
      };
    }

    if (!rawCalls || rawCalls.length === 0) {
      return {
        children: [],
        notice: `No ${direction} calls found.`,
      };
    }

    const workspaceRoots: WorkspaceRootPath[] = this.scanner
      .getWorkspaceFolders()
      .map((f, idx) => ({ rootIndex: idx, fsPath: f.uri.fsPath }));

    const parentCanonicalKey = buildCanonicalKey(fileId, line, character);

    interface RichTarget extends RawResolvedTarget {
      targetUri: vscode.Uri;
      detail?: string;
    }

    const candidates: RichTarget[] = rawCalls.map((call) => {
      const targetItem =
        direction === 'outgoing'
          ? (call as vscode.CallHierarchyOutgoingCall).to
          : (call as vscode.CallHierarchyIncomingCall).from;

      const classified = classifyCallTarget(
        targetItem.uri.fsPath,
        workspaceRoots,
        targetItem.detail,
      );

      if (classified.isExternal) {
        return {
          name: targetItem.name,
          isExternal: true,
          canonicalKey: `ext:${classified.packageName}:${targetItem.name}`,
          packageName: classified.packageName,
          targetUri: targetItem.uri,
          detail: targetItem.detail,
        };
      }

      const targetFileId = formatNodeId(classified.rootIndex, classified.relativePath);
      const tLine = targetItem.selectionRange.start.line;
      const tChar = targetItem.selectionRange.start.character;
      return {
        name: targetItem.name,
        isExternal: false,
        canonicalKey: buildCanonicalKey(targetFileId, tLine, tChar),
        fileId: targetFileId,
        relativePath: classified.relativePath,
        line: tLine,
        character: tChar,
        targetUri: targetItem.uri,
        detail: targetItem.detail,
      };
    });

    const deduped = resolveCyclesAndDedupe(parentCanonicalKey, ancestorKeys, candidates);

    // Cache text content per internal file URI to extract doc comments efficiently.
    const docCache = new Map<string, { text: string; languageId: string }>();

    const children: TreeNodeItem[] = [];
    for (let i = 0; i < deduped.length; i++) {
      const { target, isCircular } = deduped[i];

      if (target.isExternal) {
        children.push({
          id: `${parentId}#call:${direction}:ext:${i}:${encodeURIComponent(target.packageName ?? 'pkg')}:${encodeURIComponent(target.name)}`,
          name: target.name,
          kind: 'external',
          parentId,
          relativePath: target.packageName ?? 'external',
          expandable: false,
          isExternal: true,
          packageName: target.packageName,
          detail: target.detail,
          notice: `External symbol in ${target.packageName ?? 'external package'} (not expanded).`,
        });
        continue;
      }

      const targetFileId = target.fileId!;
      const relPath = target.relativePath!;
      const tLine = target.line ?? 0;
      const tChar = target.character ?? 0;
      const edgeLabel = targetFileId !== fileId ? getBasename(relPath) : undefined;

      if (isCircular) {
        children.push({
          id: `${parentId}#call:${direction}:cyc:${i}:${encodeURIComponent(target.canonicalKey)}`,
          name: target.name,
          kind: 'circular',
          parentId,
          relativePath: relPath,
          fileId: targetFileId,
          line: tLine,
          character: tChar,
          detail: target.detail,
          expandable: false,
          isCircular: true,
          edgeLabel,
          canonicalKey: target.canonicalKey,
          notice: 'Circular reference (already in ancestor call chain). Double-click to jump to definition.',
        });
        continue;
      }

      // Read doc comment gracefully for internal targets only.
      let docComment: string | undefined;
      const uriKey = target.targetUri.toString();
      try {
        let cached = docCache.get(uriKey);
        if (!cached) {
          const doc = await vscode.workspace.openTextDocument(target.targetUri);
          cached = { text: doc.getText(), languageId: doc.languageId };
          docCache.set(uriKey, cached);
        }
        docComment = extractDocComment(cached.text, tLine, cached.languageId || relPath);
      } catch {
        // Non-fatal: skip doc comment if file cannot be read.
      }

      children.push({
        id: `${parentId}#call:${direction}:${i}:${encodeURIComponent(target.canonicalKey)}`,
        name: target.name,
        kind: 'function',
        parentId,
        relativePath: relPath,
        fileId: targetFileId,
        line: tLine,
        character: tChar,
        detail: target.detail || relPath,
        docComment,
        expandable: true,
        edgeLabel,
        canonicalKey: target.canonicalKey,
      });
    }

    return { children };
  }
}
