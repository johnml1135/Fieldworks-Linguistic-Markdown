import type MarkdownIt from 'markdown-it';
import type * as vscode from 'vscode';
import type {
  WritingSystemMap,
  WritingSystemOverride,
  WritingSystemProvider,
} from './ws-registry.js';

export type { WritingSystemMap, WritingSystemOverride, WritingSystemProvider };

export interface FwmdApi {
  readonly apiVersion: 1;
  extendMarkdownIt(md: MarkdownIt): MarkdownIt;
  registerWritingSystems(provider: WritingSystemProvider): vscode.Disposable;
  readonly onDidChangeWritingSystems: vscode.Event<void>;
  hasFwmdMarker(text: string): boolean;
}
