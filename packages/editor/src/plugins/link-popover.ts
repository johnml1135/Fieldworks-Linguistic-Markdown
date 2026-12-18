import type { EditorView } from 'prosemirror-view';
import { getActiveLinkAttrs, removeLink, setLink } from '../commands.js';

export interface LinkPopoverHandle {
  close(): void;
  destroy(): void;
  isOpen(): boolean;
}

const activePopovers = new WeakMap<Document, LinkPopoverHandle>();

function positionPopover(
  el: HTMLElement,
  anchor: { left: number; bottom: number },
  doc: Document,
): void {
  const win = doc.defaultView;
  const vw = win?.innerWidth ?? 1024;
  const vh = win?.innerHeight ?? 768;
  const maxW = 340;
  const left = Math.max(8, Math.min(anchor.left, vw - maxW - 8));
  const top = Math.max(8, Math.min(anchor.bottom + 6, vh - 96));
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

export function openLinkPopover(options: {
  view: EditorView;
  anchorEl?: HTMLElement;
  coords?: { left: number; bottom: number };
  onClose?: () => void;
}): LinkPopoverHandle {
  const { view, anchorEl, coords, onClose } = options;
  const doc = view.dom.ownerDocument;
  activePopovers.get(doc)?.close();

  const existing = getActiveLinkAttrs(view.state);
  let open = true;

  const pop = doc.createElement('div');
  pop.className = 'fwmd-link-popover';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Edit link');

  const input = doc.createElement('input');
  input.type = 'url';
  input.className = 'fwmd-link-input';
  input.placeholder = 'https://… or /lexicon/…';
  input.value = existing?.href ?? '';

  const applyBtn = doc.createElement('button');
  applyBtn.type = 'button';
  applyBtn.className = 'fwmd-link-btn is-primary';
  applyBtn.textContent = 'Apply';

  pop.appendChild(input);
  pop.appendChild(applyBtn);

  let removeBtn: HTMLButtonElement | null = null;
  if (existing) {
    removeBtn = doc.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'fwmd-link-btn is-danger';
    removeBtn.textContent = 'Remove';
    pop.appendChild(removeBtn);
  }

  const cleanup = () => {
    if (!open) return;
    open = false;
    doc.removeEventListener('mousedown', onDocMouseDown);
    doc.removeEventListener('keydown', onDocKeyDown);
    pop.remove();
    if (activePopovers.get(doc) === handle) {
      activePopovers.delete(doc);
    }
    onClose?.();
  };

  const apply = () => {
    const val = input.value.trim();
    cleanup();
    if (val) {
      setLink(val)(view.state, view.dispatch, view);
    } else if (existing) {
      removeLink()(view.state, view.dispatch, view);
    }
    view.focus();
  };

  const remove = () => {
    cleanup();
    removeLink()(view.state, view.dispatch, view);
    view.focus();
  };

  applyBtn.addEventListener('mousedown', (e) => e.preventDefault());
  applyBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    apply();
  });

  removeBtn?.addEventListener('mousedown', (e) => e.preventDefault());
  removeBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    remove();
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      apply();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cleanup();
      view.focus();
    }
  });

  const onDocMouseDown = (e: MouseEvent) => {
    const target = e.target as Node | null;
    if (target && !pop.contains(target)) {
      cleanup();
    }
  };

  const onDocKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      cleanup();
      view.focus();
    }
  };

  doc.body.appendChild(pop);
  const anchorFromEl = anchorEl
    ? (() => {
        const r = anchorEl.getBoundingClientRect();
        return r.width > 0 || r.height > 0 ? { left: r.left, bottom: r.bottom } : null;
      })()
    : null;
  const anchor =
    anchorFromEl ??
    coords ??
    (() => {
      const c = view.coordsAtPos(view.state.selection.from);
      return { left: c.left, bottom: c.bottom };
    })();
  positionPopover(pop, anchor, doc);

  doc.addEventListener('mousedown', onDocMouseDown);
  doc.addEventListener('keydown', onDocKeyDown);

  input.focus();
  if (input.value) input.select();

  const handle: LinkPopoverHandle = {
    close: cleanup,
    destroy: cleanup,
    isOpen: () => open,
  };
  activePopovers.set(doc, handle);
  return handle;
}
