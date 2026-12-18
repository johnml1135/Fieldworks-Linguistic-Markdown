import type { EditorView } from 'prosemirror-view';
import {
  buildMenuActions,
  filterMenuActions,
  type MenuAction,
  type MenuActionContext,
} from './menu-actions.js';
import { formatShortcut } from './shortcut.js';

export interface MenuSearchController {
  open(anchorEl?: HTMLElement): void;
  close(): void;
  isOpen(): boolean;
  destroy(): void;
}

export function createMenuSearchController(options: {
  doc: Document;
  view: EditorView;
  getContext: () => Omit<MenuActionContext, 'state' | 'dispatch' | 'view'>;
  getDefaultAnchor?: () => HTMLElement | null;
}): MenuSearchController {
  const { doc, view, getContext, getDefaultAnchor } = options;

  const pop = doc.createElement('div');
  pop.className = 'fwmd-menu-search-popover';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Search menus');
  pop.hidden = true;

  const input = doc.createElement('input');
  input.type = 'text';
  input.className = 'fwmd-menu-search-input';
  input.placeholder = 'Search menus (table, gloss, source, bold…)';
  input.setAttribute('aria-label', 'Search menus');

  const list = doc.createElement('div');
  list.className = 'fwmd-menu-search-list';
  list.setAttribute('role', 'listbox');

  pop.appendChild(input);
  pop.appendChild(list);
  doc.body.appendChild(pop);

  let openState = false;
  let selectedIndex = 0;
  let filtered: MenuAction[] = [];

  const close = (restoreFocus = false) => {
    if (!openState) return;
    openState = false;
    pop.hidden = true;
    if (restoreFocus) {
      view.focus();
    }
  };

  const runSelected = () => {
    const chosen = filtered[selectedIndex] ?? filtered[0];
    if (!chosen) return;
    close(false);
    const prevActive = doc.activeElement;
    chosen.run();
    const nextActive = doc.activeElement;
    const openedPopover = doc.querySelector('.fwmd-link-popover') !== null;
    const movedFocusOutsidePm =
      Boolean(nextActive) &&
      nextActive !== prevActive &&
      nextActive !== doc.body &&
      !view.dom.contains(nextActive);
    if (!openedPopover && !movedFocusOutsidePm) {
      view.focus();
    }
  };

  const renderList = () => {
    const ctx = getContext();
    const all = buildMenuActions({
      ...ctx,
      state: view.state,
      dispatch: view.dispatch,
      view,
    });
    filtered = filterMenuActions(all, input.value);
    if (selectedIndex >= filtered.length) selectedIndex = 0;

    list.textContent = '';
    if (filtered.length === 0) {
      const empty = doc.createElement('div');
      empty.className = 'fwmd-menu-search-empty';
      empty.textContent = 'No matching actions';
      list.appendChild(empty);
      return;
    }

    filtered.forEach((action, idx) => {
      const row = doc.createElement('button');
      row.type = 'button';
      row.className =
        idx === selectedIndex ? 'fwmd-menu-search-item is-selected' : 'fwmd-menu-search-item';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', idx === selectedIndex ? 'true' : 'false');

      const main = doc.createElement('span');
      main.className = 'fwmd-menu-search-main';

      const title = doc.createElement('span');
      title.className = 'fwmd-menu-search-title';
      title.textContent = action.title;

      const cat = doc.createElement('span');
      cat.className = 'fwmd-menu-search-cat';
      cat.textContent = action.category;

      main.appendChild(title);
      main.appendChild(cat);
      row.appendChild(main);

      if (action.shortcut) {
        const kbd = doc.createElement('kbd');
        kbd.className = 'fwmd-menu-search-kbd';
        kbd.textContent = formatShortcut(action.shortcut);
        row.appendChild(kbd);
      }

      row.addEventListener('mousedown', (e) => e.preventDefault());
      row.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        selectedIndex = idx;
        runSelected();
      });

      list.appendChild(row);
    });
  };

  const positionPopover = (anchorEl?: HTMLElement | null) => {
    const win = doc.defaultView;
    const vw = win?.innerWidth ?? 1024;
    const vh = win?.innerHeight ?? 768;
    const rect = anchorEl?.getBoundingClientRect() ?? view.dom.getBoundingClientRect();
    const estW = 340;
    const estH = 320;
    const left = Math.max(8, Math.min(rect.left, vw - estW - 8));
    const top = Math.max(8, Math.min((anchorEl ? rect.bottom : rect.top) + 4, vh - estH - 8));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  };

  const open = (anchorEl?: HTMLElement) => {
    if (openState) {
      close(true);
      return;
    }
    openState = true;
    input.value = '';
    selectedIndex = 0;
    renderList();
    positionPopover(anchorEl ?? getDefaultAnchor?.() ?? null);
    pop.hidden = false;
    input.focus();
  };

  input.addEventListener('input', () => {
    selectedIndex = 0;
    renderList();
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) {
        selectedIndex = (selectedIndex + 1) % filtered.length;
        renderList();
        const sel = list.children[selectedIndex] as HTMLElement | undefined;
        sel?.scrollIntoView?.({ block: 'nearest' });
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) {
        selectedIndex = (selectedIndex - 1 + filtered.length) % filtered.length;
        renderList();
        const sel = list.children[selectedIndex] as HTMLElement | undefined;
        sel?.scrollIntoView?.({ block: 'nearest' });
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      runSelected();
    }
  });

  const onDocMouseDown = (e: MouseEvent) => {
    if (!openState) return;
    const target = e.target as Node | null;
    const anchor = getDefaultAnchor?.();
    if (target && !pop.contains(target) && (!anchor || !anchor.contains(target))) {
      close(false);
    }
  };

  const onDocKeyDown = (e: KeyboardEvent) => {
    if (openState && e.key === 'Escape') {
      e.preventDefault();
      close(true);
    }
  };

  doc.addEventListener('mousedown', onDocMouseDown);
  doc.addEventListener('keydown', onDocKeyDown);

  return {
    open,
    close: () => close(false),
    isOpen: () => openState,
    destroy() {
      doc.removeEventListener('mousedown', onDocMouseDown);
      doc.removeEventListener('keydown', onDocKeyDown);
      pop.remove();
    },
  };
}
