import { Fragment, type Node as PmNode } from 'prosemirror-model';
import type { EditorView, NodeView, ViewMutationRecord } from 'prosemirror-view';
import type { CustomBlockInstance, FwmdEditorHost } from '../host.js';
import { fwmdSchema } from '../schema.js';

function extractLanguage(info: string, classes?: readonly string[]): string {
  const trimmed = info.trim();
  if (trimmed && !trimmed.startsWith('{')) {
    return trimmed.split(/\s+/)[0] || '';
  }
  if (classes && classes.length > 0) {
    return classes[0];
  }
  return '';
}

export class CustomBlockNodeView implements NodeView {
  readonly dom: HTMLElement;
  readonly contentDOM?: HTMLElement;

  private node: PmNode;
  private instance: CustomBlockInstance | null = null;
  private badgeEl: HTMLDivElement | null = null;
  private lastEditable: boolean;
  private unsubscribeEditable?: () => void;

  constructor(
    node: PmNode,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    host: FwmdEditorHost,
    private readonly isEditable: () => boolean,
    subscribeEditable?: (cb: () => void) => () => void,
  ) {
    this.node = node;
    this.lastEditable = isEditable();
    this.unsubscribeEditable = subscribeEditable?.(() => {
      const editable = this.isEditable();
      if (editable !== this.lastEditable) {
        this.lastEditable = editable;
        this.instance?.update?.(this.node.textContent, editable);
      }
    });

    const doc = view.dom.ownerDocument;
    const info = String(node.attrs.info || '');
    const classes = (node.attrs.classes as readonly string[] | undefined) ?? [];
    const language = extractLanguage(info, classes);

    if (host.renderCustomBlock) {
      const rendered = host.renderCustomBlock({
        info,
        language,
        body: node.textContent,
        editable: this.lastEditable,
        updateBody: (next: string) => {
          if (!this.isEditable()) return;
          const pos = this.getPos();
          if (pos === undefined) return;
          const current = this.view.state.doc.nodeAt(pos);
          if (!current || current.textContent === next) return;
          const content = next.length > 0 ? fwmdSchema.text(next) : Fragment.empty;
          this.view.dispatch(
            this.view.state.tr.replaceWith(pos + 1, pos + 1 + current.content.size, content),
          );
        },
      });

      if (rendered) {
        this.instance = rendered;
        this.dom = doc.createElement('div');
        this.dom.className = 'fwmd-custom-block';
        if (language) this.dom.setAttribute('data-language', language);
        this.dom.appendChild(rendered.dom);
        return;
      }
    }

    // Standard code_block fallback with subtle info-string header badge
    const wrap = doc.createElement('div');
    wrap.className = 'fwmd-code-block-wrap';

    const badgeLabel = language || info.trim();
    if (badgeLabel) {
      const badge = doc.createElement('div');
      badge.className = 'fwmd-code-badge';
      badge.contentEditable = 'false';
      badge.textContent = badgeLabel;
      this.badgeEl = badge;
      wrap.appendChild(badge);
    }

    const pre = doc.createElement('pre');
    pre.className = 'fwmd-code-pre';
    const code = doc.createElement('code');
    pre.appendChild(code);
    wrap.appendChild(pre);

    this.dom = wrap;
    this.contentDOM = code;
  }

  update(node: PmNode): boolean {
    if (node.type !== this.node.type) return false;
    if (node.attrs.info !== this.node.attrs.info) return false;
    this.node = node;
    const editable = this.isEditable();
    if (this.instance) {
      this.instance.update?.(node.textContent, editable);
      this.lastEditable = editable;
      return true;
    }
    if (this.badgeEl) {
      const info = String(node.attrs.info || '');
      const classes = (node.attrs.classes as readonly string[] | undefined) ?? [];
      this.badgeEl.textContent = extractLanguage(info, classes) || info.trim();
    }
    this.lastEditable = editable;
    return true;
  }

  stopEvent(event: Event): boolean {
    if (!this.instance) return false;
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

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    if (this.instance) return true;
    if (this.badgeEl && (mutation.target === this.badgeEl || this.badgeEl.contains(mutation.target))) {
      return true;
    }
    return false;
  }

  destroy(): void {
    this.unsubscribeEditable?.();
    this.unsubscribeEditable = undefined;
    this.instance?.destroy?.();
    this.instance = null;
  }
}
