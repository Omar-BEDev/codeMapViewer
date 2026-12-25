import * as vscode from 'vscode';
import {
  formatNodeId,
  parseNodeId,
  type TreeNodeItem,
} from '../shared/protocol';
import {
  createIgnoreMatcher,
  filterAndSortDirEntries,
  getAncestorDirPaths,
  type GitignoreEntry,
  type IgnoreMatcher,
} from './workspaceScannerCore';

export {
  ALWAYS_SKIPPED_DIRS,
  createIgnoreMatcher,
  classifyFsEntry,
  filterAndSortDirEntries,
  getAncestorDirPaths,
  isSkippedDirName,
  sortEntries,
  type GitignoreEntry,
  type IgnoreMatcher,
} from './workspaceScannerCore';

export function joinPosixPath(baseUri: vscode.Uri, relativePath: string): vscode.Uri {
  if (!relativePath) {
    return baseUri;
  }
  return vscode.Uri.joinPath(baseUri, ...relativePath.split('/'));
}

export class WorkspaceScanner {
  private readonly textDecoder = new TextDecoder('utf-8');

  getWorkspaceFolders(): readonly vscode.WorkspaceFolder[] {
    return vscode.workspace.workspaceFolders ?? [];
  }

  listRoots(): TreeNodeItem[] {
    const folders = this.getWorkspaceFolders();
    return folders.map((folder, index) => ({
      id: formatNodeId(index, ''),
      name: folder.name,
      kind: 'dir',
      parentId: null,
      relativePath: '',
      expandable: true,
    }));
  }

  resolveNodeUri(nodeId: string): { folder: vscode.WorkspaceFolder; uri: vscode.Uri; rootIndex: number; relativePath: string } | null {
    const parsed = parseNodeId(nodeId);
    if (!parsed) {
      return null;
    }
    const folders = this.getWorkspaceFolders();
    const folder = folders[parsed.rootIndex];
    if (!folder) {
      return null;
    }
    const uri = joinPosixPath(folder.uri, parsed.relativePath);
    return {
      folder,
      uri,
      rootIndex: parsed.rootIndex,
      relativePath: parsed.relativePath,
    };
  }

  async buildIgnoreMatcherForDir(folder: vscode.WorkspaceFolder, dirRelPath: string): Promise<IgnoreMatcher> {
    const ancestors = getAncestorDirPaths(dirRelPath);
    const chain: GitignoreEntry[] = [];

    for (const rel of ancestors) {
      const gitignoreUri = rel
        ? vscode.Uri.joinPath(folder.uri, ...rel.split('/'), '.gitignore')
        : vscode.Uri.joinPath(folder.uri, '.gitignore');
      try {
        const bytes = await vscode.workspace.fs.readFile(gitignoreUri);
        chain.push({
          dirRelPath: rel,
          content: this.textDecoder.decode(bytes),
        });
      } catch {
        // No .gitignore at this level.
      }
    }

    return createIgnoreMatcher(chain);
  }

  async expandDirectory(nodeId: string): Promise<{ children: TreeNodeItem[]; notice?: string }> {
    const resolved = this.resolveNodeUri(nodeId);
    if (!resolved) {
      throw new Error(`Invalid directory ID: ${nodeId}`);
    }

    const stat = await vscode.workspace.fs.stat(resolved.uri);
    if (stat.type !== vscode.FileType.Directory) {
      return {
        children: [],
        notice: (stat.type & vscode.FileType.SymbolicLink) !== 0
          ? 'Symlinked directory (treated as leaf for workspace safety).'
          : 'Not a directory.',
      };
    }

    const matcher = await this.buildIgnoreMatcherForDir(resolved.folder, resolved.relativePath);
    const rawEntries = await vscode.workspace.fs.readDirectory(resolved.uri);
    const filtered = filterAndSortDirEntries(resolved.relativePath, rawEntries, matcher, vscode.FileType);

    const children: TreeNodeItem[] = filtered.map((entry) => {
      const id = formatNodeId(resolved.rootIndex, entry.relativePath);
      return {
        id,
        name: entry.name,
        kind: entry.kind,
        parentId: nodeId,
        relativePath: entry.relativePath,
        expandable: entry.expandable,
        fileId: entry.kind === 'file' ? id : undefined,
        isSymlink: entry.isSymlink || undefined,
        notice: entry.isSymlink ? 'Symlinked directory (not expanded).' : undefined,
      };
    });

    return {
      children,
      notice: children.length === 0 ? 'Empty directory (or all entries ignored).' : undefined,
    };
  }
}
