import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import {
  isWebviewMessage,
  type HostMessage,
  type WebviewMessage,
} from './shared/protocol';
import { WorkspaceScanner } from './services/workspaceScanner';
import { SymbolService } from './services/symbolService';
import { CallService } from './services/callService';
import { DependencyService } from './services/dependencyService';

const VIEW_TYPE = 'codemapViewer';
const COMMAND_OPEN = 'codemapViewer.open';

class CodeMapViewerPanel {
  private static current: CodeMapViewerPanel | undefined;

  private readonly panel: vscode.WebviewPanel;
  private readonly extensionUri: vscode.Uri;
  private readonly scanner = new WorkspaceScanner();
  private readonly symbolService = new SymbolService(this.scanner);
  private readonly callService = new CallService(this.scanner);
  private readonly dependencyService = new DependencyService(this.scanner);
  private readonly disposables: vscode.Disposable[] = [];

  static createOrShow(extensionUri: vscode.Uri): void {
    const column = vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.One;

    if (CodeMapViewerPanel.current) {
      CodeMapViewerPanel.current.panel.reveal(column);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      VIEW_TYPE,
      'CodeMap Viewer',
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'dist')],
      },
    );

    CodeMapViewerPanel.current = new CodeMapViewerPanel(panel, extensionUri);
  }

  private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri) {
    this.panel = panel;
    this.extensionUri = extensionUri;
    this.panel.webview.html = this.getHtmlForWebview(this.panel.webview);

    this.panel.webview.onDidReceiveMessage(
      (raw: unknown) => {
        void this.handleMessage(raw);
      },
      null,
      this.disposables,
    );

    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
  }

  private post(message: HostMessage): Thenable<boolean> {
    return this.panel.webview.postMessage(message);
  }

  private async handleMessage(raw: unknown): Promise<void> {
    if (!isWebviewMessage(raw)) {
      await this.post({ type: 'error', message: 'Rejected invalid webview message.' });
      return;
    }

    const msg: WebviewMessage = raw;
    try {
      switch (msg.type) {
        case 'ready': {
          const roots = this.scanner.listRoots();
          await this.post({
            type: 'init',
            roots,
            notice: roots.length === 0 ? 'No workspace folder is open.' : undefined,
          });
          break;
        }
        case 'expandDir': {
          const result = await this.scanner.expandDirectory(msg.id);
          await this.post({
            type: 'dirChildren',
            parentId: msg.id,
            children: result.children,
            notice: result.notice,
          });
          break;
        }
        case 'expandFile': {
          const result = await this.symbolService.getSymbolsForFile(msg.id);
          await this.post({
            type: 'fileSymbols',
            parentId: msg.id,
            children: result.children,
            notice: result.notice,
          });
          break;
        }
        case 'expandCall': {
          const result = await this.callService.expandCalls(
            msg.id,
            msg.fileId,
            msg.line,
            msg.character,
            msg.direction,
            msg.ancestorKeys,
          );
          await this.post({
            type: 'callChildren',
            parentId: msg.id,
            direction: msg.direction,
            children: result.children,
            notice: result.notice,
          });
          break;
        }
        case 'openTarget': {
          await this.symbolService.openFileAtPosition(
            msg.fileId,
            this.panel.viewColumn,
            msg.line,
            msg.character,
          );
          break;
        }
        case 'loadDependencies': {
          const result = await this.dependencyService.loadDependencies();
          await this.post({
            type: 'dependencies',
            entries: result.entries,
            notice: result.notice,
          });
          break;
        }
        case 'findDependencyUsages': {
          const result = await this.dependencyService.findUsages(msg.name, msg.ecosystem);
          await this.post({
            type: 'dependencyUsages',
            name: msg.name,
            usages: result.usages,
            notice: result.notice,
          });
          break;
        }
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      const nodeId = 'id' in msg ? msg.id : 'fileId' in msg ? msg.fileId : undefined;
      await this.post({ type: 'error', message: detail, nodeId });
    }
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString('base64');
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', 'main.js'),
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', 'main.css'),
    );

    const csp = [
      "default-src 'none'",
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
      `img-src ${webview.cspSource} data:`,
      `font-src ${webview.cspSource}`,
    ].join('; ');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CodeMap Viewer</title>
  <link rel="stylesheet" href="${styleUri}" />
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  private dispose(): void {
    CodeMapViewerPanel.current = undefined;
    while (this.disposables.length > 0) {
      this.disposables.pop()?.dispose();
    }
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const cmd = vscode.commands.registerCommand(COMMAND_OPEN, () => {
    CodeMapViewerPanel.createOrShow(context.extensionUri);
  });
  context.subscriptions.push(cmd);
}

export function deactivate(): void {
  // No-op.
}
