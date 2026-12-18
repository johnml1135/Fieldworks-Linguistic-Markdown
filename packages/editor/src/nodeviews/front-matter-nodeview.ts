import { parseFrontMatter } from 'markdown-it-fwmd/ws';
import type { Node as PmNode } from 'prosemirror-model';
import type { EditorView, NodeView } from 'prosemirror-view';
import { highlightYaml } from '../highlight.js';
import {
  createHighlightedTextarea,
  type HighlightedTextareaHandle,
} from '../highlighted-textarea.js';

export class FrontMatterNodeView implements NodeView {
  readonly dom: HTMLElement;
  private readonly summaryEl: HTMLSpanElement;
  private readonly toggleBtn: HTMLButtonElement;
  private readonly editorWrap: HTMLDivElement;
  private readonly textareaHandle: HighlightedTextareaHandle;
  private readonly textarea: HTMLTextAreaElement;

  private node: PmNode;
  private expanded = false;
  private lastCommittedRaw: string;
  private lastEditable: boolean;
  private unsubscribeEditable?: () => void;

  constructor(
    node: PmNode,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    private readonly isEditable: () => boolean,
    subscribeEditable?: (cb: () => void) => () => void,
  ) {
    this.node = node;
    this.lastCommittedRaw = String(node.attrs.raw || '');
    this.lastEditable = isEditable();
    this.unsubscribeEditable = subscribeEditable?.(() => {
      if (this.isEditable() !== this.lastEditable) {
        this.syncExpanded();
      }
    });

    const doc = view.dom.ownerDocument;
    this.dom = doc.createElement('div');
    this.dom.className = 'fwmd-fm-card fwmd-frontmatter';
    this.dom.setAttribute('data-fwmd-front-matter', 'true');

    const strip = doc.createElement('div');
    strip.className = 'fwmd-fm-strip';
    strip.addEventListener('click', () => {
      this.expanded = !this.expanded;
      this.syncExpanded();
    });

    const badge = doc.createElement('span');
    badge.className = 'fwmd-fm-badge';
    badge.textContent = 'FWMD';

    this.summaryEl = doc.createElement('span');
    this.summaryEl.className = 'fwmd-fm-summary';

    this.toggleBtn = doc.createElement('button');
    this.toggleBtn.type = 'button';
    this.toggleBtn.className = 'fwmd-fm-toggle';

    strip.appendChild(badge);
    strip.appendChild(this.summaryEl);
    strip.appendChild(this.toggleBtn);

    this.editorWrap = doc.createElement('div');
    this.editorWrap.className = 'fwmd-fm-editor';
    this.editorWrap.hidden = true;

    this.textareaHandle = createHighlightedTextarea({
      doc,
      className: 'fwmd-fm-textarea',
      readOnly: !this.lastEditable,
      autoResize: true,
      minRows: 4,
      highlight: highlightYaml,
      onInput: (val) => {
        const pos = this.getPos();
        if (pos === undefined || val === this.node.attrs.raw) return;
        this.lastCommittedRaw = val;
        this.renderSummary(val);
        this.view.dispatch(
          this.view.state.tr.setNodeMarkup(pos, undefined, {
            ...this.node.attrs,
            raw: val,
          }),
        );
      },
    });
    this.textareaHandle.setValue(this.lastCommittedRaw);
    this.textarea = this.textareaHandle.textarea;

    this.editorWrap.appendChild(this.textareaHandle.wrapper);
    this.dom.appendChild(strip);
    this.dom.appendChild(this.editorWrap);

    this.renderSummary(this.lastCommittedRaw);
    this.syncExpanded();
  }

  private renderSummary(raw: string): void {
    const meta = parseFrontMatter(raw).frontMatter;
    const v = meta && typeof meta['vernacular'] === 'string' && meta['vernacular'] ? meta['vernacular'] : '—';
    const a = meta && typeof meta['analysis'] === 'string' && meta['analysis'] ? meta['analysis'] : '—';
    this.summaryEl.textContent = ` · Vernacular: ${v} · Analysis: ${a}`;
  }

  private syncExpanded(): void {
    const editable = this.isEditable();
    this.lastEditable = editable;
    this.textarea.readOnly = !editable;
    this.editorWrap.hidden = !this.expanded;
    this.dom.classList.toggle('is-expanded', this.expanded);
    const label = editable ? 'Edit metadata' : 'View metadata';
    this.toggleBtn.textContent = `${label} ${this.expanded ? '▴' : '▾'}`;
  }

  update(node: PmNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    const nextRaw = String(node.attrs.raw || '');
    if (nextRaw !== this.lastCommittedRaw) {
      this.lastCommittedRaw = nextRaw;
      this.textareaHandle.setValue(nextRaw);
      this.renderSummary(nextRaw);
    }
    if (this.isEditable() !== this.lastEditable) {
      this.syncExpanded();
    }
    return true;
  }

  stopEvent(event: Event): boolean {
    if (
      event.type === 'keydown' &&
      event instanceof KeyboardEvent &&
      (event.ctrlKey || event.metaKey) &&
      (event.key === 'z' || event.key === 'y' || event.key === 'Z')
    ) {
      return false;
    }
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.textareaHandle.destroy();
    this.unsubscribeEditable?.();
    this.unsubscribeEditable = undefined;
  }
}
