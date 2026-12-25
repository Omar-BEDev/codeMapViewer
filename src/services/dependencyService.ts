import * as vscode from 'vscode';
import {
  formatNodeId,
  type DependencyEcosystem,
  type DependencyEntry,
  type DependencyUsage,
} from '../shared/protocol';
import {
  DEFAULT_MANIFEST_PARSERS,
  lineUsesPackage,
  parseManifestFile,
  type ManifestParser,
} from './dependencyServiceCore';
import {
  ALWAYS_SKIPPED_DIRS,
  WorkspaceScanner,
} from './workspaceScanner';

const MAX_SCAN_DIRS = 500;
const MAX_USAGE_RESULTS = 40;
const MAX_USAGE_FILES = 400;

const SOURCE_EXTENSIONS_BY_ECOSYSTEM: Record<DependencyEcosystem, RegExp> = {
  npm: /\.(?:[cm]?[jt]sx?)$/i,
  go: /\.go$/i,
  python: /\.pyi?$/i,
};

export class DependencyService {
  private readonly textDecoder = new TextDecoder('utf-8');

  constructor(
    private readonly scanner: WorkspaceScanner,
    private readonly parsers: ReadonlyArray<ManifestParser> = DEFAULT_MANIFEST_PARSERS,
  ) {}

  async loadDependencies(): Promise<{ entries: DependencyEntry[]; notice?: string }> {
    const folders = this.scanner.getWorkspaceFolders();
    if (folders.length === 0) {
      return { entries: [], notice: 'No workspace folder is open.' };
    }

    const entries: DependencyEntry[] = [];
    let visitedDirs = 0;

    for (let rootIndex = 0; rootIndex < folders.length; rootIndex++) {
      const folder = folders[rootIndex];
      const matcher = await this.scanner.buildIgnoreMatcherForDir(folder, '');
      const queue: string[] = [''];

      while (queue.length > 0 && visitedDirs < MAX_SCAN_DIRS) {
        const relDir = queue.shift()!;
        visitedDirs++;

        const dirUri = relDir
          ? vscode.Uri.joinPath(folder.uri, ...relDir.split('/'))
          : folder.uri;

        let dirEntries: [string, vscode.FileType][];
        try {
          dirEntries = await vscode.workspace.fs.readDirectory(dirUri);
        } catch {
          continue;
        }

        for (const [name, type] of dirEntries) {
          const childRel = relDir ? `${relDir}/${name}` : name;

          if (type === vscode.FileType.Directory) {
            if (ALWAYS_SKIPPED_DIRS.has(name) || matcher.isIgnored(childRel, true)) {
              continue;
            }
            queue.push(childRel);
            continue;
          }

          if (type !== vscode.FileType.File || matcher.isIgnored(childRel, false)) {
            continue;
          }

          if (!this.parsers.some((p) => p.matches(name))) {
            continue;
          }

          const fileUri = vscode.Uri.joinPath(dirUri, name);
          try {
            const bytes = await vscode.workspace.fs.readFile(fileUri);
            const content = this.textDecoder.decode(bytes);
            const manifestPath =
              folders.length > 1 ? `${folder.name}/${childRel}` : childRel;
            const parsed = parseManifestFile(name, content, manifestPath, this.parsers);
            if (parsed) {
              entries.push(...parsed);
            }
          } catch {
            // Skip unreadable manifest.
          }
        }
      }
    }

    return {
      entries,
      notice:
        entries.length === 0
          ? 'No supported manifests (package.json, go.mod, requirements.txt) found.'
          : undefined,
    };
  }

  async findUsages(
    packageName: string,
    ecosystem: DependencyEcosystem,
  ): Promise<{ usages: DependencyUsage[]; notice?: string }> {
    const folders = this.scanner.getWorkspaceFolders();
    if (folders.length === 0) {
      return { usages: [], notice: 'No workspace folder is open.' };
    }

    const extRegex = SOURCE_EXTENSIONS_BY_ECOSYSTEM[ecosystem];
    const usages: DependencyUsage[] = [];
    let scannedFiles = 0;

    for (let rootIndex = 0; rootIndex < folders.length; rootIndex++) {
      const folder = folders[rootIndex];
      const matcher = await this.scanner.buildIgnoreMatcherForDir(folder, '');
      const queue: string[] = [''];

      while (
        queue.length > 0 &&
        scannedFiles < MAX_USAGE_FILES &&
        usages.length < MAX_USAGE_RESULTS
      ) {
        const relDir = queue.shift()!;
        const dirUri = relDir
          ? vscode.Uri.joinPath(folder.uri, ...relDir.split('/'))
          : folder.uri;

        let dirEntries: [string, vscode.FileType][];
        try {
          dirEntries = await vscode.workspace.fs.readDirectory(dirUri);
        } catch {
          continue;
        }

        for (const [name, type] of dirEntries) {
          if (scannedFiles >= MAX_USAGE_FILES || usages.length >= MAX_USAGE_RESULTS) {
            break;
          }
          const childRel = relDir ? `${relDir}/${name}` : name;

          if (type === vscode.FileType.Directory) {
            if (ALWAYS_SKIPPED_DIRS.has(name) || matcher.isIgnored(childRel, true)) {
              continue;
            }
            queue.push(childRel);
            continue;
          }

          if (
            type !== vscode.FileType.File ||
            !extRegex.test(name) ||
            matcher.isIgnored(childRel, false)
          ) {
            continue;
          }

          scannedFiles++;
          const fileUri = vscode.Uri.joinPath(dirUri, name);
          try {
            const bytes = await vscode.workspace.fs.readFile(fileUri);
            const lines = this.textDecoder.decode(bytes).split(/\r?\n/);
            for (let i = 0; i < lines.length; i++) {
              if (lineUsesPackage(lines[i], packageName, ecosystem)) {
                usages.push({
                  fileId: formatNodeId(rootIndex, childRel),
                  relativePath: childRel,
                  line: i,
                  preview: lines[i].trim().slice(0, 120),
                });
                if (usages.length >= MAX_USAGE_RESULTS) {
                  break;
                }
              }
            }
          } catch {
            // Skip unreadable file.
          }
        }
      }
    }

    return {
      usages,
      notice: usages.length === 0 ? `No direct imports of "${packageName}" found.` : undefined,
    };
  }
}
