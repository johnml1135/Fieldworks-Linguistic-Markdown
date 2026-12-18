import type {
  ActiveSpanInfo,
  PickerKind,
  PickerRequest,
  PickerResult,
} from '@fwmd/editor';
import type MarkdownIt from 'markdown-it';
import type * as vscode from 'vscode';
import type {
  CustomBlockRenderRequest,
  CustomBlockRenderer,
  PickerContext,
  PickerProvider,
} from './live-registries.js';
import type { CustomBlockRenderResult } from './webview-protocol.js';
import type {
  WritingSystemMap,
  WritingSystemOverride,
  WritingSystemProvider,
} from './ws-registry.js';

export type {
  ActiveSpanInfo,
  CustomBlockRenderRequest,
  CustomBlockRenderResult,
  CustomBlockRenderer,
  PickerContext,
  PickerKind,
  PickerProvider,
  PickerRequest,
  PickerResult,
  WritingSystemMap,
  WritingSystemOverride,
  WritingSystemProvider,
};

export interface FwmdApi {
  readonly apiVersion: 1;
  extendMarkdownIt(md: MarkdownIt): MarkdownIt;
  registerWritingSystems(provider: WritingSystemProvider): vscode.Disposable;
  readonly onDidChangeWritingSystems: vscode.Event<void>;
  hasFwmdMarker(text: string): boolean;
  registerPicker(kind: PickerKind, provider: PickerProvider): vscode.Disposable;
  registerCustomBlockRenderer(language: string, renderer: CustomBlockRenderer): vscode.Disposable;
  getActiveWritingSystem(): ActiveSpanInfo | null;
  readonly onDidChangeActiveWritingSystem: vscode.Event<ActiveSpanInfo | null>;
  getVisibleLiveDocuments(): readonly vscode.TextDocument[];
  readonly onDidChangeVisibleLiveDocuments: vscode.Event<readonly vscode.TextDocument[]>;
}
