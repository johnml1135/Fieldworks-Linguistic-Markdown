import * as vscode from 'vscode';
import type { FwmdApi } from './api.js';
import { FwmdDiagnostics } from './diagnostics.js';
import { hasFwmdMarker } from './marker.js';
import { createFwmdMarkdownExtender } from './preview.js';
import { WsRegistry } from './ws-registry.js';

export type {
  FwmdApi,
  WritingSystemMap,
  WritingSystemOverride,
  WritingSystemProvider,
} from './api.js';

export function activate(context: vscode.ExtensionContext): FwmdApi {
  const registry = new WsRegistry();
  const wsChanged = new vscode.EventEmitter<void>();
  const diagnostics = new FwmdDiagnostics(context.extensionPath);

  const registrySub = registry.onDidChange(() => {
    wsChanged.fire();
    void vscode.commands.executeCommand('markdown.preview.refresh').then(
      undefined,
      () => undefined,
    );
  });

  context.subscriptions.push(registry, registrySub, wsChanged, diagnostics);

  const extendMarkdownIt = createFwmdMarkdownExtender((docUri) => registry.getOverrides(docUri));

  return {
    apiVersion: 1,
    extendMarkdownIt,
    registerWritingSystems(provider) {
      return new vscode.Disposable(registry.registerWritingSystems(provider).dispose);
    },
    onDidChangeWritingSystems: wsChanged.event,
    hasFwmdMarker,
  };
}

export function deactivate(): void {}
