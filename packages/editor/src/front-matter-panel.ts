import { parseFrontMatter } from 'markdown-it-fwmd/ws';
import type { EditorView } from 'prosemirror-view';
import { highlightYaml } from './highlight.js';
import {
  createHighlightedTextarea,
  type HighlightedTextareaHandle,
} from './highlighted-textarea.js';
import { fwmdSchema } from './schema.js';

export interface FrontMatterSummary {
  vernacular: string;
  analysis: string;
  text: string;
}

export function formatFrontMatterSummary(raw: string): FrontMatterSummary {
  const meta = raw ? parseFrontMatter(raw).frontMatter : null;
  const vernacular =
    meta && typeof meta['vernacular'] === 'string' && meta['vernacular']
      ? meta['vernacular']
      : '—';
  const analysis =
    meta && typeof meta['analysis'] === 'string' && meta['analysis'] ? meta['analysis'] : '—';
  return {
    vernacular,
    analysis,
    text: ` · Vernacular: ${vernacular} · Analysis: ${analysis}`,
  };
}

export function upsertFrontMatterRaw(view: EditorView, raw: string, pos?: number): boolean {
  const docNode = view.state.doc;
  if (pos !== undefined) {
    const node = docNode.nodeAt(pos);
    if (!node || node.type.name !== 'front_matter' || raw === node.attrs.raw) {
      return false;
    }
    view.dispatch(
      view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, raw }),
    );
    return true;
  }

  const hasFm = docNode.childCount > 0 && docNode.child(0).type.name === 'front_matter';
  if (hasFm) {
    const fmNode = docNode.child(0);
    if (raw === fmNode.attrs.raw) return false;
    view.dispatch(
      view.state.tr.setNodeMarkup(0, undefined, { ...fmNode.attrs, raw }),
    );
    return true;
  }

  if (raw.trim().length > 0) {
    const fmNode = fwmdSchema.nodes.front_matter.create({ raw });
    view.dispatch(view.state.tr.insert(0, fmNode));
    return true;
  }

  return false;
}

export interface FrontMatterPanelOptions {
  doc: Document;
  view: EditorView;
  isEditable: () => boolean;
  headerClassName: string;
  summaryClassName: string;
  textareaClassName: string;
  placeholder?: string;
  getPos?: () => number | undefined;
  headerTrailingEl?: HTMLElement;
  onHeaderClick?: () => void;
  onSummaryChange?: (summary: FrontMatterSummary) => void;
}

export interface FrontMatterPanelHandle {
  readonly headerEl: HTMLDivElement;
  readonly summaryEl: HTMLSpanElement;
  readonly textareaWrapper: HTMLElement;
  readonly textarea: HTMLTextAreaElement;
  sync(raw: string, opts?: { autoSize?: boolean }): void;
  setReadOnly(readOnly: boolean): void;
  destroy(): void;
}

export function createFrontMatterPanel(options: FrontMatterPanelOptions): FrontMatterPanelHandle {
  const {
    doc,
    view,
    isEditable,
    headerClassName,
    summaryClassName,
    textareaClassName,
    placeholder,
    getPos,
    headerTrailingEl,
    onHeaderClick,
    onSummaryChange,
  } = options;

  const headerEl = doc.createElement('div');
  headerEl.className = headerClassName;
  if (onHeaderClick) {
    headerEl.addEventListener('click', onHeaderClick);
  }

  const badge = doc.createElement('span');
  badge.className = 'fwmd-fm-badge';
  badge.textContent = 'FWMD';

  const summaryEl = doc.createElement('span');
  summaryEl.className = summaryClassName;

  headerEl.appendChild(badge);
  headerEl.appendChild(summaryEl);
  if (headerTrailingEl) {
    headerEl.appendChild(headerTrailingEl);
  }

  let lastCommittedRaw = '';

  const updateSummary = (raw: string) => {
    const summary = formatFrontMatterSummary(raw);
    summaryEl.textContent = summary.text;
    onSummaryChange?.(summary);
  };

  const textareaHandle: HighlightedTextareaHandle = createHighlightedTextarea({
    doc,
    className: textareaClassName,
    readOnly: !isEditable(),
    autoResize: true,
    minRows: 4,
    placeholder,
    highlight: highlightYaml,
    onInput: (val) => {
      if (!isEditable()) return;
      if (getPos) {
        const pos = getPos();
        if (pos === undefined) return;
        lastCommittedRaw = val;
        updateSummary(val);
        upsertFrontMatterRaw(view, val, pos);
      } else {
        lastCommittedRaw = val;
        updateSummary(val);
        upsertFrontMatterRaw(view, val);
      }
    },
  });

  updateSummary('');

  return {
    headerEl,
    summaryEl,
    textareaWrapper: textareaHandle.wrapper,
    textarea: textareaHandle.textarea,
    sync(raw, opts) {
      if (raw !== lastCommittedRaw) {
        lastCommittedRaw = raw;
        textareaHandle.setValue(raw);
      }
      updateSummary(raw);
      if (opts?.autoSize) {
        textareaHandle.autoSize();
      }
    },
    setReadOnly(readOnly) {
      textareaHandle.setReadOnly(readOnly);
    },
    destroy() {
      textareaHandle.destroy();
    },
  };
}
