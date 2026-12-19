import type { PickerKind, PickerRequest, PickerResult, TextChange } from '@fwmd/editor';
import type { CustomBlockRenderResult } from './webview-protocol.js';
import type { DisposableLike } from './ws-registry.js';

export interface PickerContext {
  documentUri: string;
}

export type PickerProvider = (
  request: PickerRequest,
  context: PickerContext,
) => Promise<PickerResult | null | undefined> | PickerResult | null | undefined;

export interface CustomBlockRenderRequest {
  language: string;
  info: string;
  body: string;
  editable: boolean;
  documentUri: string;
}

export type CustomBlockRenderer = (
  request: CustomBlockRenderRequest,
) => Promise<CustomBlockRenderResult | null | undefined> | CustomBlockRenderResult | null | undefined;

export class PickerRegistry {
  readonly #entries = new Map<PickerKind, PickerProvider[]>();

  register(kind: PickerKind, provider: PickerProvider): DisposableLike {
    const list = this.#entries.get(kind) ?? [];
    list.push(provider);
    this.#entries.set(kind, list);

    let disposed = false;
    return {
      dispose: () => {
        if (disposed) return;
        disposed = true;
        const cur = this.#entries.get(kind);
        if (!cur) return;
        const idx = cur.lastIndexOf(provider);
        if (idx !== -1) cur.splice(idx, 1);
        if (cur.length === 0) this.#entries.delete(kind);
      },
    };
  }

  has(kind: PickerKind): boolean {
    return (this.#entries.get(kind)?.length ?? 0) > 0;
  }

  async resolve(request: PickerRequest, context: PickerContext): Promise<PickerResult | null> {
    const list = this.#entries.get(request.kind);
    if (!list || list.length === 0) return null;
    const provider = list[list.length - 1];
    try {
      const result = await provider(request, context);
      return result ?? null;
    } catch {
      return null;
    }
  }

  dispose(): void {
    this.#entries.clear();
  }
}

export class CustomBlockRegistry {
  readonly #entries = new Map<string, CustomBlockRenderer[]>();
  readonly #listeners = new Set<() => void>();

  onDidChange(listener: () => void): DisposableLike {
    this.#listeners.add(listener);
    return {
      dispose: () => {
        this.#listeners.delete(listener);
      },
    };
  }

  register(language: string, renderer: CustomBlockRenderer): DisposableLike {
    const key = language.trim().toLowerCase();
    const list = this.#entries.get(key) ?? [];
    list.push(renderer);
    this.#entries.set(key, list);
    this.#emitChange();

    let disposed = false;
    return {
      dispose: () => {
        if (disposed) return;
        disposed = true;
        const cur = this.#entries.get(key);
        if (!cur) return;
        const idx = cur.lastIndexOf(renderer);
        if (idx !== -1) cur.splice(idx, 1);
        if (cur.length === 0) this.#entries.delete(key);
        this.#emitChange();
      },
    };
  }

  languages(): string[] {
    return [...this.#entries.keys()];
  }

  async resolve(request: CustomBlockRenderRequest): Promise<CustomBlockRenderResult | null> {
    const key = request.language.trim().toLowerCase();
    const list = this.#entries.get(key);
    if (!list || list.length === 0) return null;
    for (let i = list.length - 1; i >= 0; i--) {
      try {
        const result = await list[i](request);
        if (result !== undefined && result !== null) return result;
      } catch {
        // Isolate throwing companion renderer
      }
    }
    return null;
  }

  dispose(): void {
    this.#entries.clear();
    this.#listeners.clear();
  }

  #emitChange(): void {
    for (const listener of [...this.#listeners]) {
      listener();
    }
  }
}

export interface LineCharPos {
  readonly line: number;
  readonly character: number;
}

export interface LineCharRange {
  readonly start: LineCharPos;
  readonly end: LineCharPos;
}

export type DiagnosticRangeLike = LineCharRange | { readonly range: LineCharRange };

function extractRange(item: DiagnosticRangeLike): LineCharRange {
  return 'range' in item ? item.range : item;
}

function samePos(a: LineCharPos, b: LineCharPos): boolean {
  return a.line === b.line && a.character === b.character;
}

export function isDiagnosticRevealSelection(
  selection: LineCharRange,
  diagnostics: readonly DiagnosticRangeLike[],
): boolean {
  if (samePos(selection.start, selection.end)) return false;
  return diagnostics.some((item) => {
    const r = extractRange(item);
    return samePos(r.start, selection.start) && samePos(r.end, selection.end);
  });
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * Computes a single surrogate-safe UTF-16 minimal replacement between `prevText` and `nextText`.
 */
export function computeMinimalTextChange(prevText: string, nextText: string): TextChange | null {
  if (prevText === nextText) return null;
  let start = 0;
  const minLen = Math.min(prevText.length, nextText.length);
  while (start < minLen && prevText.charCodeAt(start) === nextText.charCodeAt(start)) {
    start++;
  }
  if (start > 0 && isLowSurrogate(prevText.charCodeAt(start))) {
    start--;
  }

  let prevEnd = prevText.length;
  let nextEnd = nextText.length;
  while (
    prevEnd > start &&
    nextEnd > start &&
    prevText.charCodeAt(prevEnd - 1) === nextText.charCodeAt(nextEnd - 1)
  ) {
    prevEnd--;
    nextEnd--;
  }
  if (prevEnd < prevText.length && isHighSurrogate(prevText.charCodeAt(prevEnd - 1))) {
    prevEnd++;
    nextEnd++;
  }

  return {
    from: start,
    to: prevEnd,
    insert: nextText.slice(start, nextEnd),
  };
}

/**
 * Epoch-guards webview `flushRequest`/`flushDone` round-trips against concurrent
 * `onDidChangeTextDocument` updates from other sessions or external editors.
 */
export class FlushEpochGuard {
  #epoch = 0;
  #nextId = 1;
  readonly #waiters = new Map<
    number,
    { epoch: number; resolve: (text: string | undefined) => void }
  >();

  get epoch(): number {
    return this.#epoch;
  }

  bump(): void {
    this.#epoch++;
    for (const waiter of this.#waiters.values()) {
      waiter.resolve(undefined);
    }
    this.#waiters.clear();
  }

  beginRequest(resolve: (text: string | undefined) => void): { id: number; epoch: number } {
    const id = this.#nextId++;
    const epoch = this.#epoch;
    this.#waiters.set(id, { epoch, resolve });
    return { id, epoch };
  }

  complete(id: number, text: string): boolean {
    const waiter = this.#waiters.get(id);
    if (!waiter) return false;
    this.#waiters.delete(id);
    if (waiter.epoch !== this.#epoch) {
      waiter.resolve(undefined);
      return false;
    }
    waiter.resolve(text);
    return true;
  }

  cancel(id: number): void {
    this.#waiters.delete(id);
  }

  clear(): void {
    for (const waiter of this.#waiters.values()) {
      waiter.resolve(undefined);
    }
    this.#waiters.clear();
  }
}

export function shouldRequestLiveFlush(opts: {
  requestFromWebview: boolean;
  ready: boolean;
  disposed: boolean;
  panelActive: boolean;
  hasPendingLocal: boolean;
}): boolean {
  return (
    opts.requestFromWebview &&
    opts.ready &&
    !opts.disposed &&
    (opts.panelActive || opts.hasPendingLocal)
  );
}

export const FWMD_LIVE_VIEW_TYPE = 'fwmd.liveEditor';
export const FWMD_LIVE_MARKDOWN_VIEW_TYPE = 'fwmd.liveEditorMarkdown';

export function isFwmdCustomViewType(viewType: unknown): boolean {
  return viewType === FWMD_LIVE_VIEW_TYPE || viewType === FWMD_LIVE_MARKDOWN_VIEW_TYPE;
}

export function pickLiveViewType(uri: { path?: string; fsPath?: string }): string {
  const pathStr = (uri.path || uri.fsPath || '').toLowerCase();
  return pathStr.endsWith('.fw.md') ? FWMD_LIVE_VIEW_TYPE : FWMD_LIVE_MARKDOWN_VIEW_TYPE;
}

export function getCustomTabUri(
  input: unknown,
  expectedViewType: string | readonly string[],
): string | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const candidate = input as { viewType?: unknown; uri?: { toString(): string } };
  const matches = Array.isArray(expectedViewType)
    ? typeof candidate.viewType === 'string' && expectedViewType.includes(candidate.viewType)
    : candidate.viewType === expectedViewType;
  if (matches && candidate.uri) {
    return candidate.uri.toString();
  }
  return undefined;
}
