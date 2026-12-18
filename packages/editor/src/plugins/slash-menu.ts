import { type EditorState, Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { getActiveBlockType, isMarkActive } from '../commands.js';
import type { WritingSystemOverride } from '../host.js';
import { fwmdSchema } from '../schema.js';
import { filterSlashItems, getSlashItems, type SlashItem } from './slash-items.js';

export interface SlashMenuState {
  active: boolean;
  from: number;
  to: number;
  query: string;
  selectedIndex: number;
  dismissedPos: number | null;
}

export const slashMenuPluginKey = new PluginKey<SlashMenuState>('fwmd-slash-menu');
const SLASH_META = 'fwmd-slash-menu-meta';

interface SlashMatch {
  from: number;
  to: number;
  query: string;
}

function detectSlashTrigger(state: EditorState, editable: boolean): SlashMatch | null {
  if (!editable) return null;
  const sel = state.selection;
  if (!sel.empty || !(sel instanceof TextSelection)) return null;
  if (getActiveBlockType(state) === 'code_block') return null;
  if (isMarkActive(state, fwmdSchema.marks.code)) return null;

  const { $from } = sel;
  if (!$from.parent.isTextblock) return null;
  const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\ufffc', '\ufffc');
  const m = /(?:^|\s)(\/([^\s/]*))$/.exec(textBefore);
  if (!m) return null;

  const fullMatch = m[1];
  const query = m[2];
  return {
    from: sel.from - fullMatch.length,
    to: sel.from,
    query,
  };
}

export function isSlashMenuOpen(state: EditorState): boolean {
  return slashMenuPluginKey.getState(state)?.active ?? false;
}

function positionPopup(el: HTMLElement, coords: { left: number; bottom: number }, doc: Document): void {
  const win = doc.defaultView;
  const vw = win?.innerWidth ?? 1024;
  const vh = win?.innerHeight ?? 768;
  const maxW = 290;
  const estH = 260;
  const left = Math.max(8, Math.min(coords.left, vw - maxW - 8));
  const top = coords.bottom + estH > vh - 8 ? Math.max(8, coords.bottom - estH - 24) : coords.bottom + 6;
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

export interface SlashMenuPluginOptions {
  isEditable: () => boolean;
  subscribeEditable?: (cb: () => void) => () => void;
  getHostWs?: () => Record<string, WritingSystemOverride>;
}

export function slashMenuPlugin(options: SlashMenuPluginOptions): Plugin<SlashMenuState> {
  const getItemsForState = (state: EditorState, query: string): SlashItem[] =>
    filterSlashItems(getSlashItems(state, options.getHostWs?.()), query);

  const executeItem = (view: EditorView, match: SlashMenuState, item: SlashItem): boolean => {
    const deleteTr = view.state.tr
      .delete(match.from, match.to)
      .setMeta(SLASH_META, { type: 'close' });
    view.dispatch(deleteTr);
    item.run(view.state, view.dispatch, view);
    view.focus();
    return true;
  };

  return new Plugin<SlashMenuState>({
    key: slashMenuPluginKey,
    state: {
      init(_config, instance) {
        const m = detectSlashTrigger(instance, options.isEditable());
        return m
          ? {
              active: true,
              from: m.from,
              to: m.to,
              query: m.query,
              selectedIndex: 0,
              dismissedPos: null,
            }
          : {
              active: false,
              from: 0,
              to: 0,
              query: '',
              selectedIndex: 0,
              dismissedPos: null,
            };
      },
      apply(tr, prev, _oldState, newState) {
        const meta = tr.getMeta(SLASH_META) as
          | { type: 'dismiss'; pos: number }
          | { type: 'close' }
          | { type: 'select'; index: number }
          | undefined;

        if (meta?.type === 'close') {
          return {
            active: false,
            from: 0,
            to: 0,
            query: '',
            selectedIndex: 0,
            dismissedPos: null,
          };
        }
        if (meta?.type === 'dismiss') {
          return {
            active: false,
            from: 0,
            to: 0,
            query: '',
            selectedIndex: 0,
            dismissedPos: meta.pos,
          };
        }
        if (meta?.type === 'select' && prev.active) {
          return {
            ...prev,
            selectedIndex: meta.index,
          };
        }

        const m = detectSlashTrigger(newState, options.isEditable());
        if (!m) {
          return {
            active: false,
            from: 0,
            to: 0,
            query: '',
            selectedIndex: 0,
            dismissedPos: null,
          };
        }
        if (prev.dismissedPos === m.from && !tr.docChanged) {
          return prev;
        }
        const items = getItemsForState(newState, m.query);
        const clampedIdx =
          items.length === 0 ? 0 : Math.min(prev.selectedIndex, items.length - 1);
        return {
          active: true,
          from: m.from,
          to: m.to,
          query: m.query,
          selectedIndex: m.query !== prev.query ? 0 : clampedIdx,
          dismissedPos: null,
        };
      },
    },
    props: {
      handleKeyDown(view, event) {
        const ps = slashMenuPluginKey.getState(view.state);
        if (!ps || !ps.active) return false;
        const items = getItemsForState(view.state, ps.query);

        if (event.key === 'Escape') {
          event.preventDefault();
          view.dispatch(view.state.tr.setMeta(SLASH_META, { type: 'dismiss', pos: ps.from }));
          return true;
        }

        if (items.length === 0) return false;

        if (event.key === 'ArrowDown') {
          event.preventDefault();
          const next = (ps.selectedIndex + 1) % items.length;
          view.dispatch(view.state.tr.setMeta(SLASH_META, { type: 'select', index: next }));
          return true;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          const next = (ps.selectedIndex - 1 + items.length) % items.length;
          view.dispatch(view.state.tr.setMeta(SLASH_META, { type: 'select', index: next }));
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          event.preventDefault();
          const chosen = items[ps.selectedIndex] ?? items[0];
          if (chosen) {
            return executeItem(view, ps, chosen);
          }
        }
        return false;
      },
    },
    view(editorView) {
      const doc = editorView.dom.ownerDocument;
      if (!doc || typeof doc.createElement !== 'function') {
        return {};
      }

      const menuEl = doc.createElement('div');
      menuEl.className = 'fwmd-slash-menu';
      menuEl.setAttribute('role', 'listbox');
      menuEl.hidden = true;
      doc.body.appendChild(menuEl);

      const close = () => {
        const ps = slashMenuPluginKey.getState(editorView.state);
        if (ps?.active) {
          editorView.dispatch(editorView.state.tr.setMeta(SLASH_META, { type: 'dismiss', pos: ps.from }));
        } else {
          menuEl.hidden = true;
        }
      };

      const render = (view: EditorView) => {
        const ps = slashMenuPluginKey.getState(view.state);
        if (!ps || !ps.active || !options.isEditable()) {
          menuEl.hidden = true;
          return;
        }

        const items = getItemsForState(view.state, ps.query);
        menuEl.textContent = '';

        if (items.length === 0) {
          const empty = doc.createElement('div');
          empty.className = 'fwmd-slash-empty';
          empty.textContent = 'No matching commands';
          menuEl.appendChild(empty);
        } else {
          items.forEach((item, idx) => {
            const btn = doc.createElement('button');
            btn.type = 'button';
            btn.className =
              idx === ps.selectedIndex ? 'fwmd-slash-item is-selected' : 'fwmd-slash-item';
            btn.setAttribute('role', 'option');
            btn.setAttribute('aria-selected', idx === ps.selectedIndex ? 'true' : 'false');

            const title = doc.createElement('span');
            title.className = 'fwmd-slash-title';
            title.textContent = item.title;

            const desc = doc.createElement('span');
            desc.className = 'fwmd-slash-desc';
            desc.textContent = item.description;

            btn.appendChild(title);
            btn.appendChild(desc);

            btn.addEventListener('mousedown', (e) => {
              e.preventDefault();
            });
            btn.addEventListener('click', (e) => {
              e.preventDefault();
              e.stopPropagation();
              executeItem(view, ps, item);
            });
            menuEl.appendChild(btn);
          });
        }

        const coords = view.coordsAtPos(ps.from);
        positionPopup(menuEl, { left: coords.left, bottom: coords.bottom }, doc);
        menuEl.hidden = false;
      };

      const onDocMouseDown = (e: MouseEvent) => {
        const target = e.target as Node | null;
        if (!menuEl.hidden && target && !menuEl.contains(target)) {
          close();
        }
      };

      const onBlur = () => {
        close();
      };

      const onScroll = () => {
        if (!menuEl.hidden) close();
      };

      const win = doc.defaultView;
      doc.addEventListener('mousedown', onDocMouseDown);
      editorView.dom.addEventListener('blur', onBlur);
      win?.addEventListener('scroll', onScroll, true);

      const unsubEditable = options.subscribeEditable?.(() => {
        if (!options.isEditable()) {
          menuEl.hidden = true;
        }
      });

      render(editorView);

      return {
        update(view) {
          render(view);
        },
        destroy() {
          unsubEditable?.();
          doc.removeEventListener('mousedown', onDocMouseDown);
          editorView.dom.removeEventListener('blur', onBlur);
          win?.removeEventListener('scroll', onScroll, true);
          menuEl.remove();
        },
      };
    },
  });
}
