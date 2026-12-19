import '@fwmd/editor/style.css';
import './webview.css';

import {
  CUSTOM_BLOCK_HTML_POLICY,
  createFwmdEditor,
  renderSanitizedHtml,
  type CustomBlockContext,
  type CustomBlockInstance,
  type EditorCodeAction,
  type EditorDiagnostic,
  type EditorHover,
  type FwmdEditor,
  type PickerResult,
  type WritingSystemOverride,
} from '@fwmd/editor';
import { parseFrontMatter } from 'markdown-it-fwmd/ws';
import type {
  CustomBlockRenderResult,
  HostToWebview,
  WebviewToHost,
} from '../webview-protocol.js';
import { hasMatchingCodeBlockFence } from './custom-block-match.js';

interface VsCodeWebviewApi {
  postMessage(message: WebviewToHost): void;
}

declare function acquireVsCodeApi(): VsCodeWebviewApi;

const vscode = acquireVsCodeApi();
const app = document.getElementById('app');
if (!app) {
  throw new Error('FWMD webview root #app not found');
}

const bannerSlot = document.createElement('div');
const editorSlot = document.createElement('div');
app.appendChild(bannerSlot);
app.appendChild(editorSlot);

let editor: FwmdEditor | null = null;
let infoBannerDismissed = false;
let hasActiveError = false;
let customBlockLanguages = new Set<string>();
let lastWritingSystems: Record<string, WritingSystemOverride> = {};
let lastEditable = true;
let lastDiagnostics: EditorDiagnostic[] = [];
let lastNativeSource = false;
let lastIgnoreDiagnosticSources: string[] = ['cSpell'];
let localEditorVersion = 0;
let nextRequestId = 1;

interface PendingRequest {
  resolve: (value: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

const pendingRequests = new Map<number, PendingRequest>();

function sendRequest<T>(
  buildMessage: (id: number) => WebviewToHost,
  timeoutMs: number,
  fallback: T,
): Promise<T> {
  const id = nextRequestId++;
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => {
      pendingRequests.delete(id);
      resolve(fallback);
    }, timeoutMs);
    pendingRequests.set(id, {
      resolve: (value) => resolve(value as T),
      timer,
    });
    vscode.postMessage(buildMessage(id));
  });
}

function settleRequest(id: number, value: unknown): void {
  const entry = pendingRequests.get(id);
  if (!entry) return;
  clearTimeout(entry.timer);
  pendingRequests.delete(id);
  entry.resolve(value);
}

function hasFwmdMarkerText(text: string): boolean {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const { frontMatter } = parseFrontMatter(clean);
  return frontMatter !== null && frontMatter['fwmd'] === '1';
}

function clearBanners(): void {
  bannerSlot.textContent = '';
}

function showBanner(opts: {
  text: string;
  isInfo: boolean;
  dismissible?: boolean;
}): void {
  clearBanners();
  const banner = document.createElement('div');
  banner.className = opts.isInfo ? 'fwmd-host-banner is-info' : 'fwmd-host-banner';
  banner.setAttribute('role', opts.isInfo ? 'status' : 'alert');

  const msgEl = document.createElement('span');
  msgEl.className = 'fwmd-host-banner-text';
  msgEl.textContent = opts.text;

  const actionsEl = document.createElement('div');
  actionsEl.className = 'fwmd-host-banner-actions';

  const openTextBtn = document.createElement('button');
  openTextBtn.type = 'button';
  openTextBtn.className = 'fwmd-host-banner-btn';
  openTextBtn.textContent = 'Open as Plain Text';
  openTextBtn.addEventListener('click', () => {
    vscode.postMessage({ type: 'openAsText' });
  });
  actionsEl.appendChild(openTextBtn);

  if (opts.dismissible) {
    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'fwmd-host-banner-btn is-secondary';
    dismissBtn.textContent = 'Dismiss';
    dismissBtn.addEventListener('click', () => {
      infoBannerDismissed = true;
      clearBanners();
    });
    actionsEl.appendChild(dismissBtn);
  }

  banner.appendChild(msgEl);
  banner.appendChild(actionsEl);
  bannerSlot.appendChild(banner);
}

function updateNonFwmdNotice(text: string): void {
  if (hasActiveError) return;
  if (hasFwmdMarkerText(text)) {
    infoBannerDismissed = false;
    clearBanners();
    return;
  }
  if (!infoBannerDismissed && text.trim().length > 0) {
    showBanner({
      text: 'This file does not declare `fwmd: 1` front matter. You can still edit visually or switch to plain text.',
      isInfo: true,
      dismissible: true,
    });
  } else if (text.trim().length === 0) {
    clearBanners();
  }
}

function renderFallbackCodeBlock(target: HTMLElement, body: string): void {
  target.textContent = '';
  const pre = document.createElement('pre');
  const code = document.createElement('code');
  code.textContent = body;
  pre.appendChild(code);
  target.appendChild(pre);
}

function createHostCustomBlock(ctx: CustomBlockContext): CustomBlockInstance | null {
  const key = ctx.language.trim().toLowerCase();
  if (!key || !customBlockLanguages.has(key)) {
    return null;
  }

  const dom = document.createElement('div');
  dom.className = 'fwmd-custom-block-host';
  renderFallbackCodeBlock(dom, ctx.body);

  let destroyed = false;
  let seq = 0;

  const refresh = (body: string, editable: boolean) => {
    const mySeq = ++seq;
    void sendRequest<CustomBlockRenderResult | null>(
      (id) => ({
        type: 'customBlockRequest',
        id,
        language: ctx.language,
        info: ctx.info,
        body,
        editable,
      }),
      10_000,
      null,
    ).then((rendered) => {
      if (destroyed || mySeq !== seq) return;
      if (!rendered) {
        renderFallbackCodeBlock(dom, body);
        return;
      }
      if (rendered.text !== undefined) {
        dom.textContent = rendered.text;
      } else if (rendered.html !== undefined) {
        renderSanitizedHtml(dom, rendered.html, CUSTOM_BLOCK_HTML_POLICY);
      } else {
        renderFallbackCodeBlock(dom, body);
      }
    });
  };

  refresh(ctx.body, ctx.editable);

  return {
    dom,
    update(body: string, editable?: boolean) {
      refresh(body, editable ?? ctx.editable);
    },
    destroy() {
      destroyed = true;
      seq++;
    },
  };
}

function mountEditor(msg: Extract<HostToWebview, { type: 'init' }>): void {
  editor?.destroy();
  editor = null;
  hasActiveError = false;
  localEditorVersion = 0;
  lastWritingSystems = msg.writingSystems;
  lastEditable = msg.editable;
  lastDiagnostics = msg.diagnostics;
  lastNativeSource = !!msg.nativeSource;
  lastIgnoreDiagnosticSources = msg.ignoreDiagnosticSourcesInVernacular ?? ['cSpell'];
  customBlockLanguages = new Set(
    (msg.customBlockLanguages ?? []).map((lang) => lang.trim().toLowerCase()).filter(Boolean),
  );
  updateNonFwmdNotice(msg.text);

  editor = createFwmdEditor(editorSlot, msg.text, {
    writingSystems: msg.writingSystems,
    editable: msg.editable,
    ignoreDiagnosticSourcesInVernacular: lastIgnoreDiagnosticSources,
    onRequestNativeSource: lastNativeSource
      ? () => vscode.postMessage({ type: 'openAsText' })
      : undefined,
    onChange(event) {
      hasActiveError = false;
      localEditorVersion = event.version;
      updateNonFwmdNotice(event.text);
      vscode.postMessage({
        type: 'change',
        text: event.text,
        changes: event.changes,
        version: event.version,
      });
    },
    onActiveWritingSystemChange(info) {
      vscode.postMessage({ type: 'activeWs', info });
    },
    getHover(offset) {
      return sendRequest<EditorHover | null>(
        (id) => ({ type: 'hoverRequest', id, offset }),
        10_000,
        null,
      );
    },
    onHoverCommand(uri) {
      vscode.postMessage({ type: 'hoverCommand', uri });
    },
    getCodeActions(from, to) {
      return sendRequest<EditorCodeAction[]>(
        (id) => ({ type: 'codeActionsRequest', id, from, to }),
        10_000,
        [],
      );
    },
    openPicker(request) {
      return sendRequest<PickerResult | null>(
        (id) => ({ type: 'pickerRequest', id, request }),
        120_000,
        null,
      );
    },
    renderCustomBlock: createHostCustomBlock,
    onError(error) {
      hasActiveError = true;
      showBanner({
        text: error.message,
        isInfo: false,
        dismissible: false,
      });
      vscode.postMessage({
        type: 'error',
        reason: error.reason,
        message: error.message,
        line: error.line,
      });
    },
  });

  if (Array.isArray(msg.diagnostics) && msg.diagnostics.length > 0) {
    editor.setDiagnostics(msg.diagnostics, msg.diagnosticsVersion);
  }
  vscode.postMessage({ type: 'activeWs', info: editor.getActiveWritingSystem() });
}

window.addEventListener('message', (event: MessageEvent<HostToWebview>) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  switch (msg.type) {
    case 'init':
      mountEditor(msg);
      break;
    case 'setText': {
      const prevText = editor?.getText();
      hasActiveError = false;
      clearBanners();
      if (msg.editable !== undefined) {
        lastEditable = msg.editable;
        editor?.setEditable(msg.editable);
      }
      if (msg.text !== prevText) {
        lastDiagnostics = [];
      }
      editor?.setText(msg.text);
      if (editor && msg.text !== prevText && !hasActiveError) {
        localEditorVersion++;
      }
      updateNonFwmdNotice(msg.text);
      vscode.postMessage({ type: 'versionSync', version: localEditorVersion });
      break;
    }
    case 'setEditable':
      lastEditable = msg.editable;
      editor?.setEditable(msg.editable);
      break;
    case 'setWritingSystems':
      lastWritingSystems = msg.writingSystems;
      editor?.setWritingSystems(msg.writingSystems);
      if (editor) {
        vscode.postMessage({ type: 'activeWs', info: editor.getActiveWritingSystem() });
      }
      break;
    case 'setIgnoreDiagnosticSources':
      lastIgnoreDiagnosticSources = msg.sources;
      editor?.setIgnoreDiagnosticSourcesInVernacular?.(msg.sources);
      break;
    case 'setDiagnostics':
      if (msg.version >= localEditorVersion) {
        lastDiagnostics = msg.diagnostics;
      }
      editor?.setDiagnostics(msg.diagnostics, msg.version);
      break;
    case 'revealRange':
      editor?.revealRange(msg.from, msg.to);
      break;
    case 'command':
      if (!editor) break;
      if (msg.command === 'toggleVernacular') {
        editor.toggleWritingSystem({ via: 'v' });
      } else if (msg.command === 'toggleAnalysis') {
        editor.toggleWritingSystem({ via: 'a' });
      } else if (msg.command === 'exitSpan') {
        editor.exitWritingSystem();
      } else if (msg.command === 'insertGloss') {
        editor.insertGlossExample();
      }
      break;
    case 'setCustomBlockLanguages': {
      const nextLanguages = new Set(
        msg.languages.map((lang) => lang.trim().toLowerCase()).filter(Boolean),
      );
      const changed = new Set<string>();
      for (const lang of nextLanguages) {
        if (!customBlockLanguages.has(lang)) changed.add(lang);
      }
      for (const lang of customBlockLanguages) {
        if (!nextLanguages.has(lang)) changed.add(lang);
      }
      customBlockLanguages = nextLanguages;
      if (
        changed.size > 0 &&
        editor &&
        !hasActiveError &&
        hasMatchingCodeBlockFence(editor.getText(), changed)
      ) {
        mountEditor({
          type: 'init',
          text: editor.getText(),
          editable: lastEditable,
          writingSystems: lastWritingSystems,
          diagnostics: lastDiagnostics,
          diagnosticsVersion: 0,
          customBlockLanguages: [...customBlockLanguages],
          nativeSource: lastNativeSource,
          ignoreDiagnosticSourcesInVernacular: lastIgnoreDiagnosticSources,
        });
        vscode.postMessage({ type: 'versionSync', version: 0 });
      }
      break;
    }
    case 'hoverReply':
      settleRequest(msg.id, msg.hover);
      break;
    case 'codeActionsReply':
      settleRequest(msg.id, msg.actions);
      break;
    case 'pickerReply':
      settleRequest(msg.id, msg.result);
      break;
    case 'customBlockReply':
      settleRequest(msg.id, msg.rendered);
      break;
    case 'flushRequest':
      vscode.postMessage({
        type: 'flushDone',
        id: msg.id,
        text: editor?.getText() ?? '',
      });
      break;
  }
});

vscode.postMessage({ type: 'ready' });
