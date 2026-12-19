import { randomBytes } from 'node:crypto';
import type {
  ActiveSpanInfo,
  EditorCodeAction,
  EditorDiagnostic,
  EditorHover,
  TextChange,
  WritingSystemOverride,
} from '@fwmd/editor';
import * as vscode from 'vscode';
import {
  FWMD_LIVE_MARKDOWN_VIEW_TYPE,
  FWMD_LIVE_VIEW_TYPE,
  type CustomBlockRegistry,
  FlushEpochGuard,
  type PickerRegistry,
  computeMinimalTextChange,
  getCustomTabUri,
  isDiagnosticRevealSelection,
  isFwmdCustomViewType,
  pickLiveViewType,
  shouldRequestLiveFlush,
} from './live-registries.js';
import { buildWebviewHtml } from './webview-html.js';
import { extractHoverInfo } from './hover-extract.js';
import type { HostToWebview, LiveEditorCommand, WebviewToHost } from './webview-protocol.js';

export { FWMD_LIVE_MARKDOWN_VIEW_TYPE, FWMD_LIVE_VIEW_TYPE, isFwmdCustomViewType, pickLiveViewType };

const DEBOUNCE_MS = 250;
const SAVE_FLUSH_TIMEOUT_MS = 1_000;

interface QueuedStep {
  prevText: string;
  changes: TextChange[];
  nextText: string;
  version: number;
}

function toEditorSeverity(severity: vscode.DiagnosticSeverity): EditorDiagnostic['severity'] {
  switch (severity) {
    case vscode.DiagnosticSeverity.Error:
      return 'error';
    case vscode.DiagnosticSeverity.Warning:
      return 'warning';
    default:
      return 'info';
  }
}

function mapDiagnostics(document: vscode.TextDocument): EditorDiagnostic[] {
  return vscode.languages.getDiagnostics(document.uri).map((d) => ({
    code:
      d.code !== undefined
        ? String(typeof d.code === 'object' ? d.code.value : d.code)
        : undefined,
    severity: toEditorSeverity(d.severity),
    message: d.message,
    from: document.offsetAt(d.range.start),
    to: document.offsetAt(d.range.end),
    source: d.source,
  }));
}

function extractHoverText(
  hovers: readonly vscode.Hover[],
  document: vscode.TextDocument,
) {
  return extractHoverInfo(hovers, (pos) => document.offsetAt(pos as vscode.Position));
}

function extractCodeActions(
  actions: readonly (vscode.CodeAction | vscode.Command)[],
  document: vscode.TextDocument,
): EditorCodeAction[] {
  const out: EditorCodeAction[] = [];
  for (const item of actions) {
    if (!('edit' in item) || !item.edit) continue;
    const textEdits = item.edit.get(document.uri);
    if (!textEdits || textEdits.length === 0) continue;
    const edits: TextChange[] = textEdits.map((te) => ({
      from: document.offsetAt(te.range.start),
      to: document.offsetAt(te.range.end),
      insert: te.newText,
    }));
    out.push({
      title: item.title,
      ...(item.kind ? { kind: item.kind.value } : {}),
      edits,
    });
  }
  return out;
}

function sameActiveWs(a: ActiveSpanInfo | null, b: ActiveSpanInfo | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.lang === b.lang &&
    a.via === b.via &&
    a.dir === b.dir &&
    a.name === b.name &&
    a.font === b.font &&
    a.keyboard === b.keyboard
  );
}

function replacesDirtyTextTab(version: string): boolean {
  const [major, minor] = version.split('.').map((n) => Number.parseInt(n, 10));
  if (major === undefined || minor === undefined || Number.isNaN(major) || Number.isNaN(minor)) {
    return false;
  }
  return major > 1 || (major === 1 && minor >= 119);
}

function isDocumentWritable(document: vscode.TextDocument): boolean {
  return vscode.workspace.fs.isWritableFileSystem(document.uri.scheme) !== false;
}

function localRootsFor(extensionUri: vscode.Uri, document: vscode.TextDocument): vscode.Uri[] {
  const roots = [vscode.Uri.joinPath(extensionUri, 'dist')];
  if (document.uri.scheme === 'file') {
    roots.push(vscode.Uri.joinPath(document.uri, '..'));
  }
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    roots.push(folder.uri);
  }
  return roots;
}

class LiveSession {
  readonly uriKey: string;
  ready = false;
  disposed = false;
  activeWs: ActiveSpanInfo | null = null;

  #lastAppliedText: string;
  #latestWebviewText: string;
  #queuedSteps: QueuedStep[] = [];
  #editorVersion = 0;
  #latestWebviewVersion = 0;
  #appliedWebviewVersion = 0;
  #debounceTimer: ReturnType<typeof setTimeout> | undefined;
  #applyingEdit = false;
  #inFlightTargetText: string | undefined;
  #inFlightApply: Promise<void> | null = null;
  readonly #flushGuard = new FlushEpochGuard();
  #allowedHoverCommands = new Set<string>();

  constructor(
    readonly document: vscode.TextDocument,
    readonly panel: vscode.WebviewPanel,
    readonly deps: {
      getWritingSystems: (docUri: string) => Record<string, WritingSystemOverride>;
      getIgnoreDiagnosticSourcesInVernacular?: () => string[];
      pickerRegistry: PickerRegistry;
      customBlockRegistry: CustomBlockRegistry;
      onActiveWsUpdate: (session: LiveSession) => void;
      onVisibilityUpdate: () => void;
      onOpenAsText: (uri: vscode.Uri) => void;
    },
  ) {
    this.uriKey = document.uri.toString();
    const initial = document.getText();
    this.#lastAppliedText = initial;
    this.#latestWebviewText = initial;
  }

  post(msg: HostToWebview): void {
    if (this.disposed) return;
    void this.panel.webview.postMessage(msg);
  }

  async handleMessage(msg: WebviewToHost): Promise<void> {
    if (this.disposed || !msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'ready': {
        this.ready = true;
        this.#flushGuard.bump();
        const text = this.document.getText();
        this.#lastAppliedText = text;
        this.#latestWebviewText = text;
        this.#queuedSteps.length = 0;
        this.#editorVersion = 0;
        this.#latestWebviewVersion = 0;
        this.#appliedWebviewVersion = 0;
        this.post({
          type: 'init',
          text,
          editable: isDocumentWritable(this.document),
          writingSystems: this.deps.getWritingSystems(this.uriKey),
          diagnostics: mapDiagnostics(this.document),
          diagnosticsVersion: 0,
          customBlockLanguages: this.deps.customBlockRegistry.languages(),
          nativeSource: true,
          ignoreDiagnosticSourcesInVernacular:
            this.deps.getIgnoreDiagnosticSourcesInVernacular?.() ?? ['cSpell'],
        });
        this.deps.onVisibilityUpdate();
        break;
      }

      case 'change': {
        const prevText = this.#queuedSteps.at(-1)?.nextText ?? this.#lastAppliedText;
        this.#latestWebviewText = msg.text;
        this.#latestWebviewVersion = msg.version;
        this.#editorVersion = Math.max(this.#editorVersion, msg.version);
        this.#queuedSteps.push({
          prevText,
          changes: msg.changes,
          nextText: msg.text,
          version: msg.version,
        });
        this.#scheduleApply();
        break;
      }

      case 'activeWs': {
        this.activeWs = msg.info;
        this.deps.onActiveWsUpdate(this);
        break;
      }

      case 'hoverRequest': {
        let hover: EditorHover | null = null;
        this.#allowedHoverCommands.clear();
        try {
          const pos = this.document.positionAt(msg.offset);
          const hovers =
            (await vscode.commands.executeCommand<vscode.Hover[]>(
              'vscode.executeHoverProvider',
              this.document.uri,
              pos,
            )) ?? [];
          const extracted = extractHoverText(hovers, this.document);
          hover = extracted.hover;
          this.#allowedHoverCommands = extracted.allowedCommands;
        } catch {
          hover = null;
          this.#allowedHoverCommands.clear();
        }
        this.post({ type: 'hoverReply', id: msg.id, hover });
        break;
      }

      case 'hoverCommand': {
        if (!this.#allowedHoverCommands.has(msg.uri)) {
          break;
        }
        try {
          const parsed = vscode.Uri.parse(msg.uri);
          const commandId = parsed.path.replace(/^\//, '');
          if (!commandId) break;
          let args: unknown[] = [];
          if (parsed.query) {
            let decoded: unknown;
            try {
              decoded = JSON.parse(parsed.query);
            } catch {
              decoded = JSON.parse(decodeURIComponent(parsed.query));
            }
            args = Array.isArray(decoded) ? decoded : [decoded];
          }
          await vscode.commands.executeCommand(commandId, ...args);
        } catch {
          // Ignore malformed or failing command invocations from hover links.
        }
        break;
      }

      case 'codeActionsRequest': {
        let actions: EditorCodeAction[] = [];
        try {
          const range = new vscode.Range(
            this.document.positionAt(msg.from),
            this.document.positionAt(msg.to),
          );
          const raw =
            (await vscode.commands.executeCommand<(vscode.CodeAction | vscode.Command)[]>(
              'vscode.executeCodeActionProvider',
              this.document.uri,
              range,
            )) ?? [];
          actions = extractCodeActions(raw, this.document);
        } catch {
          actions = [];
        }
        this.post({ type: 'codeActionsReply', id: msg.id, actions });
        break;
      }

      case 'pickerRequest': {
        const result = await this.deps.pickerRegistry.resolve(msg.request, {
          documentUri: this.uriKey,
        });
        this.post({ type: 'pickerReply', id: msg.id, result });
        break;
      }

      case 'customBlockRequest': {
        const rendered = await this.deps.customBlockRegistry.resolve({
          language: msg.language,
          info: msg.info,
          body: msg.body,
          editable: msg.editable,
          documentUri: this.uriKey,
        });
        this.post({ type: 'customBlockReply', id: msg.id, rendered });
        break;
      }

      case 'openAsText': {
        await this.flush(true);
        this.deps.onOpenAsText(this.document.uri);
        break;
      }

      case 'error': {
        // Non-destructive banner is already rendered inside the webview.
        break;
      }

      case 'flushDone': {
        this.#flushGuard.complete(msg.id, msg.text);
        break;
      }

      case 'versionSync': {
        this.#editorVersion = msg.version;
        if (this.#queuedSteps.length === 0 && this.#latestWebviewText === this.#lastAppliedText) {
          this.#latestWebviewVersion = msg.version;
          this.#appliedWebviewVersion = msg.version;
        }
        this.sendDiagnostics();
        break;
      }
    }
  }

  onDidChangeDocument(e: vscode.TextDocumentChangeEvent): void {
    if (e.document !== this.document || e.contentChanges.length === 0) return;
    this.#flushGuard.bump();
    const nextText = this.document.getText();
    if (this.#applyingEdit && nextText === this.#inFlightTargetText) {
      this.#lastAppliedText = nextText;
      return;
    }
    if (nextText === this.#lastAppliedText) return;

    clearTimeout(this.#debounceTimer);
    this.#debounceTimer = undefined;
    this.#queuedSteps.length = 0;
    this.#lastAppliedText = nextText;
    this.#latestWebviewText = nextText;
    this.#editorVersion++;
    this.#latestWebviewVersion = this.#editorVersion;
    this.#appliedWebviewVersion = this.#editorVersion;

    if (this.ready && !this.disposed) {
      this.post({
        type: 'setText',
        text: nextText,
        editable: isDocumentWritable(this.document),
      });
    }
  }

  sendWritingSystems(): void {
    if (!this.ready || this.disposed) return;
    this.post({
      type: 'setWritingSystems',
      writingSystems: this.deps.getWritingSystems(this.uriKey),
    });
  }

  sendCustomBlockLanguages(): void {
    if (!this.ready || this.disposed) return;
    this.post({
      type: 'setCustomBlockLanguages',
      languages: this.deps.customBlockRegistry.languages(),
    });
  }

  sendIgnoreDiagnosticSources(): void {
    if (!this.ready || this.disposed) return;
    this.post({
      type: 'setIgnoreDiagnosticSources',
      sources: this.deps.getIgnoreDiagnosticSourcesInVernacular?.() ?? ['cSpell'],
    });
  }

  sendDiagnostics(): void {
    if (!this.ready || this.disposed) return;
    const hasPendingLocal = this.#latestWebviewVersion > this.#appliedWebviewVersion;
    const version = hasPendingLocal ? this.#appliedWebviewVersion : this.#editorVersion;
    this.post({
      type: 'setDiagnostics',
      diagnostics: mapDiagnostics(this.document),
      version,
    });
  }

  revealRange(from: number, to: number): void {
    if (!this.ready || this.disposed) return;
    this.panel.reveal(this.panel.viewColumn, false);
    this.post({ type: 'revealRange', from, to });
  }

  runCommand(command: LiveEditorCommand): void {
    if (!this.ready || this.disposed) return;
    this.post({ type: 'command', command });
  }

  async flush(requestFromWebview = true, timeoutMs = SAVE_FLUSH_TIMEOUT_MS): Promise<void> {
    clearTimeout(this.#debounceTimer);
    this.#debounceTimer = undefined;

    const work = async () => {
      const hasPendingLocal =
        this.#queuedSteps.length > 0 || this.#latestWebviewText !== this.#lastAppliedText;
      if (
        shouldRequestLiveFlush({
          requestFromWebview,
          ready: this.ready,
          disposed: this.disposed,
          panelActive: this.panel.active,
          hasPendingLocal,
        })
      ) {
        const startEpoch = this.#flushGuard.epoch;
        const latest = await this.#requestWebviewText(Math.min(400, timeoutMs));
        if (
          latest !== undefined &&
          this.#flushGuard.epoch === startEpoch &&
          latest !== this.#latestWebviewText
        ) {
          this.#latestWebviewText = latest;
        }
      }
      if (this.#inFlightApply) {
        await this.#inFlightApply;
      }
      await this.#applyPendingEdits();
    };

    await Promise.race([
      work(),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  dispose(): void {
    if (this.disposed) return;
    clearTimeout(this.#debounceTimer);
    this.#debounceTimer = undefined;
    this.#flushGuard.clear();
    this.#allowedHoverCommands.clear();
    if (this.#queuedSteps.length > 0 || this.#latestWebviewText !== this.#lastAppliedText) {
      void this.#applyPendingEdits();
    }
    this.disposed = true;
  }

  #scheduleApply(): void {
    clearTimeout(this.#debounceTimer);
    this.#debounceTimer = setTimeout(() => {
      this.#debounceTimer = undefined;
      void this.#applyPendingEdits();
    }, DEBOUNCE_MS);
  }

  #requestWebviewText(timeoutMs: number): Promise<string | undefined> {
    if (!this.ready || this.disposed) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      let id = 0;
      const timer = setTimeout(() => {
        this.#flushGuard.cancel(id);
        resolve(undefined);
      }, timeoutMs);
      const started = this.#flushGuard.beginRequest((text) => {
        clearTimeout(timer);
        resolve(text);
      });
      id = started.id;
      this.post({ type: 'flushRequest', id });
    });
  }

  async #applyPendingEdits(): Promise<void> {
    if (this.#applyingEdit) {
      await this.#inFlightApply;
      if (this.#queuedSteps.length === 0 && this.#latestWebviewText === this.#lastAppliedText) {
        return;
      }
    }

    while (this.#queuedSteps.length > 0 || this.#latestWebviewText !== this.#lastAppliedText) {
      const steps = this.#queuedSteps.splice(0, this.#queuedSteps.length);
      const targetText = steps.at(-1)?.nextText ?? this.#latestWebviewText;
      const targetVersion = steps.at(-1)?.version ?? this.#latestWebviewVersion;
      const currentDocText = this.document.getText();

      if (targetText === currentDocText) {
        this.#lastAppliedText = targetText;
        this.#appliedWebviewVersion = targetVersion;
        continue;
      }

      const edit = new vscode.WorkspaceEdit();
      if (steps.length === 1 && steps[0].prevText === currentDocText && steps[0].changes.length > 0) {
        for (const c of steps[0].changes) {
          edit.replace(
            this.document.uri,
            new vscode.Range(this.document.positionAt(c.from), this.document.positionAt(c.to)),
            c.insert,
          );
        }
      } else {
        const diff = computeMinimalTextChange(currentDocText, targetText);
        if (!diff) {
          this.#lastAppliedText = currentDocText;
          continue;
        }
        edit.replace(
          this.document.uri,
          new vscode.Range(this.document.positionAt(diff.from), this.document.positionAt(diff.to)),
          diff.insert,
        );
      }

      this.#applyingEdit = true;
      this.#inFlightTargetText = targetText;
      let applied = false;
      const applyPromise = (async () => {
        try {
          applied = await vscode.workspace.applyEdit(edit);
        } catch {
          applied = false;
        } finally {
          this.#applyingEdit = false;
          this.#inFlightTargetText = undefined;
        }
      })();
      this.#inFlightApply = applyPromise;
      await applyPromise;
      this.#inFlightApply = null;

      if (applied) {
        this.#lastAppliedText = targetText;
        this.#appliedWebviewVersion = targetVersion;
      } else {
        // Avoid spinning if VS Code rejected the edit (e.g., read-only file).
        const docText = this.document.getText();
        this.#lastAppliedText = docText;
        this.#latestWebviewText = docText;
        this.#queuedSteps.length = 0;
        if (this.ready && !this.disposed) {
          this.post({
            type: 'setText',
            text: docText,
            editable: isDocumentWritable(this.document),
          });
        }
        break;
      }
    }
  }
}

export interface FwmdLiveEditorDeps {
  extensionUri: vscode.Uri;
  getWritingSystems: (docUri: string) => Record<string, WritingSystemOverride>;
  getIgnoreDiagnosticSourcesInVernacular?: () => string[];
  pickerRegistry: PickerRegistry;
  customBlockRegistry: CustomBlockRegistry;
  statusBarItem: vscode.StatusBarItem;
  onOpenAsText: (uri: vscode.Uri) => Promise<void> | void;
}

export class FwmdCustomEditorProvider
  implements vscode.CustomTextEditorProvider, vscode.Disposable
{
  readonly #deps: FwmdLiveEditorDeps;
  readonly #sessions = new Map<string, LiveSession[]>();
  readonly #activeWsChanged = new vscode.EventEmitter<ActiveSpanInfo | null>();
  readonly #visibleDocsChanged = new vscode.EventEmitter<readonly vscode.TextDocument[]>();
  readonly #subs: vscode.Disposable[] = [];
  readonly #textAllowed = new Map<string, number>();

  #knownTextEditors = new Set<vscode.TextEditor>(vscode.window.visibleTextEditors);
  #currentActiveWs: ActiveSpanInfo | null = null;
  #visibleUrisKey = '';

  readonly onDidChangeActiveWritingSystem = this.#activeWsChanged.event;
  readonly onDidChangeVisibleLiveDocuments = this.#visibleDocsChanged.event;

  constructor(deps: FwmdLiveEditorDeps) {
    this.#deps = deps;
    this.#subs.push(
      this.#activeWsChanged,
      this.#visibleDocsChanged,
      vscode.languages.onDidChangeDiagnostics((e) => {
        for (const uri of e.uris) {
          const list = this.#sessions.get(uri.toString());
          if (!list) continue;
          for (const session of list) {
            session.sendDiagnostics();
          }
        }
      }),
      vscode.window.onDidChangeVisibleTextEditors((editors) => {
        const fresh = editors.filter((e) => !this.#knownTextEditors.has(e));
        this.#knownTextEditors = new Set(editors);
        for (const editor of fresh) {
          void this.#redirectProblemsReveal(editor);
        }
        this.#updateStatusBarAndActiveWs();
      }),
      deps.customBlockRegistry.onDidChange(() => {
        this.refreshCustomBlockLanguages();
      }),
    );
  }

  resolveCustomTextEditor(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
  ): void {
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: localRootsFor(this.#deps.extensionUri, document),
    };

    const nonce = randomBytes(16).toString('base64');
    const scriptUri = panel.webview
      .asWebviewUri(vscode.Uri.joinPath(this.#deps.extensionUri, 'dist', 'webview.js'))
      .toString();
    const styleUri = panel.webview
      .asWebviewUri(vscode.Uri.joinPath(this.#deps.extensionUri, 'dist', 'webview.css'))
      .toString();

    panel.webview.html = buildWebviewHtml({
      cspSource: panel.webview.cspSource,
      scriptUri,
      styleUri,
      nonce,
    });

    const session = new LiveSession(document, panel, {
      getWritingSystems: this.#deps.getWritingSystems,
      getIgnoreDiagnosticSourcesInVernacular: this.#deps.getIgnoreDiagnosticSourcesInVernacular,
      pickerRegistry: this.#deps.pickerRegistry,
      customBlockRegistry: this.#deps.customBlockRegistry,
      onActiveWsUpdate: (s) => {
        if (s.panel.active) {
          this.#updateStatusBarAndActiveWs();
        }
      },
      onVisibilityUpdate: () => {
        this.#updateVisibleDocs();
        this.#updateStatusBarAndActiveWs();
      },
      onOpenAsText: (uri) => {
        void this.#deps.onOpenAsText(uri);
      },
    });

    const key = session.uriKey;
    this.#sessions.set(key, [...(this.#sessions.get(key) ?? []), session]);

    const subs: vscode.Disposable[] = [
      panel.webview.onDidReceiveMessage((msg: WebviewToHost) => {
        void session.handleMessage(msg);
      }),
      vscode.workspace.onDidChangeTextDocument((e) => {
        session.onDidChangeDocument(e);
      }),
      vscode.workspace.onWillSaveTextDocument((e) => {
        if (e.document === document) {
          e.waitUntil(session.flush(true, SAVE_FLUSH_TIMEOUT_MS));
        }
      }),
      panel.onDidChangeViewState((e) => {
        if (e.webviewPanel.active) {
          const list = this.#sessions.get(key) ?? [];
          this.#sessions.set(key, [...list.filter((s) => s !== session), session]);
        } else {
          void session.flush(false, SAVE_FLUSH_TIMEOUT_MS);
        }
        this.#updateVisibleDocs();
        this.#updateStatusBarAndActiveWs();
      }),
    ];

    panel.onDidDispose(() => {
      session.dispose();
      for (const s of subs) s.dispose();
      const rest = (this.#sessions.get(key) ?? []).filter((s) => s !== session);
      if (rest.length > 0) this.#sessions.set(key, rest);
      else this.#sessions.delete(key);
      this.#updateVisibleDocs();
      this.#updateStatusBarAndActiveWs();
    });

    this.#updateVisibleDocs();
    this.#updateStatusBarAndActiveWs();
  }

  getActiveWritingSystem(): ActiveSpanInfo | null {
    return this.#currentActiveWs;
  }

  getVisibleLiveDocuments(): readonly vscode.TextDocument[] {
    const docs: vscode.TextDocument[] = [];
    const seen = new Set<string>();
    for (const list of this.#sessions.values()) {
      for (const session of list) {
        if (session.panel.visible && !seen.has(session.uriKey)) {
          seen.add(session.uriKey);
          docs.push(session.document);
        }
      }
    }
    return docs;
  }

  refreshWritingSystems(): void {
    for (const list of this.#sessions.values()) {
      for (const session of list) {
        session.sendWritingSystems();
      }
    }
  }

  refreshCustomBlockLanguages(): void {
    for (const list of this.#sessions.values()) {
      for (const session of list) {
        session.sendCustomBlockLanguages();
      }
    }
  }

  refreshIgnoreDiagnosticSources(): void {
    for (const list of this.#sessions.values()) {
      for (const session of list) {
        session.sendIgnoreDiagnosticSources();
      }
    }
  }

  allowTextEditor(uri: vscode.Uri): void {
    this.#textAllowed.set(uri.toString(), Date.now() + 5_000);
  }

  runCommand(command: LiveEditorCommand): boolean {
    const active = this.#findActiveSession();
    if (!active) return false;
    active.runCommand(command);
    return true;
  }

  dispose(): void {
    for (const list of this.#sessions.values()) {
      for (const session of list) {
        session.dispose();
      }
    }
    this.#sessions.clear();
    for (const sub of this.#subs) {
      sub.dispose();
    }
  }

  #findActiveSession(): LiveSession | undefined {
    for (const list of this.#sessions.values()) {
      for (const session of list) {
        if (session.panel.active) return session;
      }
    }
    const activeInput = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    const uriKey =
      activeInput instanceof vscode.TabInputCustom
        ? getCustomTabUri(activeInput, [FWMD_LIVE_VIEW_TYPE, FWMD_LIVE_MARKDOWN_VIEW_TYPE])
        : undefined;
    if (uriKey) {
      return this.#sessions.get(uriKey)?.at(-1);
    }
    return undefined;
  }

  #updateVisibleDocs(): void {
    const docs = this.getVisibleLiveDocuments();
    const key = docs
      .map((d) => d.uri.toString())
      .sort()
      .join('\n');
    if (key === this.#visibleUrisKey) return;
    this.#visibleUrisKey = key;
    this.#visibleDocsChanged.fire(docs);
  }

  #updateStatusBarAndActiveWs(): void {
    let activeSession: LiveSession | undefined;
    for (const list of this.#sessions.values()) {
      for (const session of list) {
        if (session.panel.active) {
          activeSession = session;
          break;
        }
      }
      if (activeSession) break;
    }

    const nextWs = activeSession ? activeSession.activeWs : null;
    if (!sameActiveWs(this.#currentActiveWs, nextWs)) {
      this.#currentActiveWs = nextWs;
      this.#activeWsChanged.fire(nextWs);
    }

    const bar = this.#deps.statusBarItem;
    if (!activeSession) {
      bar.hide();
      return;
    }

    if (nextWs && (nextWs.lang || nextWs.via)) {
      const label = nextWs.name
        ? `${nextWs.name} (${nextWs.lang ?? (nextWs.via === 'v' ? 'v' : 'a')})`
        : (nextWs.lang ?? (nextWs.via === 'v' ? 'Vernacular' : 'Analysis'));
      const dirSuffix = nextWs.dir ? ` [${nextWs.dir.toUpperCase()}]` : '';
      bar.text = `$(globe) FWMD: ${label}${dirSuffix}`;
      const details = [
        nextWs.lang ? `Language: ${nextWs.lang}` : undefined,
        nextWs.via ? `Role: ${nextWs.via === 'v' ? 'Vernacular' : 'Analysis'}` : undefined,
        nextWs.dir ? `Direction: ${nextWs.dir.toUpperCase()}` : undefined,
        nextWs.font ? `Font: ${nextWs.font}` : undefined,
        nextWs.keyboard ? `Keyboard: ${nextWs.keyboard}` : undefined,
      ].filter((line): line is string => Boolean(line));
      bar.tooltip = details.join('\n');
    } else {
      bar.text = '$(book) FWMD';
      bar.tooltip = 'FieldWorks Markdown Live Editor — click to open as plain text';
    }
    bar.show();
  }

  async #redirectProblemsReveal(editor: vscode.TextEditor): Promise<void> {
    const key = editor.document.uri.toString();
    const copies = this.#sessions.get(key) ?? [];
    if (copies.length === 0) return;

    const liveTab = vscode.window.tabGroups.all
      .flatMap((g) => g.tabs)
      .find(
        (t) =>
          t.input instanceof vscode.TabInputCustom &&
          isFwmdCustomViewType(t.input.viewType) &&
          t.input.uri.toString() === key,
      );
    if (!liveTab) return;
    if ((this.#textAllowed.get(key) ?? 0) > Date.now()) return;

    const liveViewType =
      liveTab.input instanceof vscode.TabInputCustom
        ? liveTab.input.viewType
        : pickLiveViewType(editor.document.uri);

    const matched = await this.#waitForDiagnosticSelection(editor);
    if (!matched) return;
    if ((this.#textAllowed.get(key) ?? 0) > Date.now()) return;

    const currentCopies = this.#sessions.get(key) ?? [];
    const targetSession =
      currentCopies.find((s) => s.ready && s.panel.viewColumn === editor.viewColumn) ??
      currentCopies.filter((s) => s.ready).at(-1);
    if (!targetSession) return;

    const from = editor.document.offsetAt(editor.selection.start);
    const to = editor.document.offsetAt(editor.selection.end);

    const textTab = vscode.window.tabGroups.all
      .flatMap((g) => g.tabs)
      .find((t) => t.input instanceof vscode.TabInputText && t.input.uri.toString() === key);

    let revealedSession = targetSession;
    const liveColumn = targetSession.panel.viewColumn ?? liveTab.group.viewColumn;

    if (textTab && editor.document.isDirty) {
      let replaced = false;
      if (replacesDirtyTextTab(vscode.version)) {
        try {
          await vscode.window.showTextDocument(editor.document, {
            viewColumn: textTab.group.viewColumn,
            preserveFocus: false,
          });
          await vscode.commands.executeCommand('reopenActiveEditorWith', liveViewType);
          replaced = true;
        } catch {
          replaced = false;
        }
      }
      if (replaced) {
        revealedSession =
          (await this.#waitForLiveSessionInColumn(key, textTab.group.viewColumn)) ?? targetSession;
      } else {
        await vscode.commands.executeCommand('vscode.openWith', editor.document.uri, liveViewType, {
          viewColumn: liveColumn,
        });
      }
    } else {
      if (textTab) {
        await vscode.window.tabGroups.close(textTab);
      }
      await vscode.commands.executeCommand('vscode.openWith', editor.document.uri, liveViewType, {
        viewColumn: liveColumn,
      });
    }

    revealedSession.revealRange(from, to);
  }

  #waitForDiagnosticSelection(editor: vscode.TextEditor): Promise<boolean> {
    const check = () =>
      isDiagnosticRevealSelection(
        editor.selection,
        vscode.languages.getDiagnostics(editor.document.uri),
      );
    if (check()) return Promise.resolve(true);

    return new Promise<boolean>((resolve) => {
      const subs: vscode.Disposable[] = [];
      let settled = false;
      const done = (value: boolean) => {
        if (settled) return;
        settled = true;
        for (const d of subs) d.dispose();
        resolve(value);
      };
      const timer = setTimeout(() => done(false), 1_000);
      subs.push(
        { dispose: () => clearTimeout(timer) },
        vscode.window.onDidChangeTextEditorSelection((e) => {
          if (e.textEditor === editor) done(check());
        }),
        vscode.window.onDidChangeVisibleTextEditors((eds) => {
          if (!eds.includes(editor)) done(false);
        }),
      );
    });
  }

  async #waitForLiveSessionInColumn(
    key: string,
    column: vscode.ViewColumn,
  ): Promise<LiveSession | undefined> {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const found = (this.#sessions.get(key) ?? []).find(
        (s) => s.ready && s.panel.viewColumn === column,
      );
      if (found) return found;
      await new Promise((r) => setTimeout(r, 100));
    }
    return undefined;
  }
}
