import { type Command, Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import {
  getActiveBlockType,
  isMarkActive,
  toggleBold,
  toggleCode,
  toggleItalic,
  toggleStrike,
  toggleWritingSystem,
} from '../commands.js';
import type { EditorMode, WritingSystemOverride } from '../host.js';
import { fwmdSchema } from '../schema.js';
import { type LinkPopoverHandle, openLinkPopover } from './link-popover.js';
import { formatShortcut } from './shortcut.js';
import { isSlashMenuOpen } from './slash-menu.js';
import { getActiveWritingSystemFromState } from './ws-decorations.js';
import { buildWsPickerDropdownContent, positionDropdown } from './ws-picker.js';

export const bubbleMenuPluginKey = new PluginKey('fwmd-bubble-menu');

export interface BubbleMenuPluginOptions {
  isEditable: () => boolean;
  getEditorMode?: () => EditorMode;
  subscribeEditable?: (cb: () => void) => () => void;
  getHostWs?: () => Record<string, WritingSystemOverride>;
}

export function bubbleMenuPlugin(options: BubbleMenuPluginOptions): Plugin {
  return new Plugin({
    key: bubbleMenuPluginKey,
    view(editorView) {
      const doc = editorView.dom.ownerDocument;
      if (!doc || typeof doc.createElement !== 'function') {
        return {};
      }

      const menuEl = doc.createElement('div');
      menuEl.className = 'fwmd-bubble-menu';
      menuEl.setAttribute('role', 'toolbar');
      menuEl.setAttribute('aria-label', 'Selection formatting');
      menuEl.hidden = true;
      doc.body.appendChild(menuEl);

      const wsDropdownEl = doc.createElement('div');
      wsDropdownEl.className = 'fwmd-dropdown';
      wsDropdownEl.setAttribute('role', 'menu');
      wsDropdownEl.hidden = true;
      doc.body.appendChild(wsDropdownEl);

      let linkPopover: LinkPopoverHandle | null = null;
      let suppressed = false;

      const closeWsDropdown = () => {
        wsDropdownEl.hidden = true;
      };

      const hide = () => {
        closeWsDropdown();
        menuEl.hidden = true;
      };

      const runCmd = (cmd: Command) => {
        closeWsDropdown();
        cmd(editorView.state, editorView.dispatch, editorView);
        editorView.focus();
      };

      const makeBtn = (
        label: string,
        title: string,
        className: string | undefined,
        onClick: (btn: HTMLButtonElement) => void,
      ): HTMLButtonElement => {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = className ? `fwmd-tb-btn ${className}` : 'fwmd-tb-btn';
        btn.textContent = label;
        btn.title = title;
        btn.setAttribute('aria-label', title);
        btn.addEventListener('mousedown', (e) => e.preventDefault());
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          onClick(btn);
        });
        return btn;
      };

      const boldBtn = makeBtn('B', formatShortcut('Bold (Mod+B)'), 'fwmd-tb-bold', () => runCmd(toggleBold()));
      const italicBtn = makeBtn('I', formatShortcut('Italic (Mod+I)'), 'fwmd-tb-italic', () =>
        runCmd(toggleItalic()),
      );
      const strikeBtn = makeBtn('S', formatShortcut('Strikethrough (Mod+Shift+X)'), 'fwmd-tb-strike', () =>
        runCmd(toggleStrike()),
      );
      const codeBtn = makeBtn('</>', formatShortcut('Inline code (Mod+`)'), 'fwmd-tb-mono', () =>
        runCmd(toggleCode()),
      );
      const linkBtn = makeBtn('Link', 'Link', undefined, (btn) => {
        closeWsDropdown();
        linkPopover = openLinkPopover({ view: editorView, anchorEl: btn });
      });

      const sep = doc.createElement('span');
      sep.className = 'fwmd-tb-sep';

      const vBtn = makeBtn('V', 'Vernacular (.v)', undefined, () =>
        runCmd(toggleWritingSystem({ via: 'v' })),
      );
      const aBtn = makeBtn('A', 'Analysis (.a)', undefined, () =>
        runCmd(toggleWritingSystem({ via: 'a' })),
      );
      const langBtn = makeBtn('Lang ▾', 'Choose writing system', 'fwmd-tb-dropdown-btn', (btn) => {
        if (!wsDropdownEl.hidden) {
          closeWsDropdown();
          return;
        }
        buildWsPickerDropdownContent({
          doc,
          view: editorView,
          hostWs: options.getHostWs?.(),
          container: wsDropdownEl,
          onClose: closeWsDropdown,
        });
        positionDropdown(wsDropdownEl, btn, doc, 250, 280);
        wsDropdownEl.hidden = false;
      });

      menuEl.appendChild(boldBtn);
      menuEl.appendChild(italicBtn);
      menuEl.appendChild(strikeBtn);
      menuEl.appendChild(codeBtn);
      menuEl.appendChild(linkBtn);
      menuEl.appendChild(sep);
      menuEl.appendChild(vBtn);
      menuEl.appendChild(aBtn);
      menuEl.appendChild(langBtn);

      const setPressed = (btn: HTMLButtonElement, active: boolean) => {
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      };

      const updateView = (view: EditorView) => {
        const state = view.state;
        const sel = state.selection;
        const editorMode = options.getEditorMode ? options.getEditorMode() : 'rich';
        const shouldShow =
          !suppressed &&
          options.isEditable() &&
          editorMode === 'rich' &&
          !sel.empty &&
          sel instanceof TextSelection &&
          getActiveBlockType(state) !== 'code_block' &&
          !isSlashMenuOpen(state);

        if (!shouldShow) {
          hide();
          return;
        }

        setPressed(boldBtn, isMarkActive(state, fwmdSchema.marks.strong));
        setPressed(italicBtn, isMarkActive(state, fwmdSchema.marks.em));
        setPressed(strikeBtn, isMarkActive(state, fwmdSchema.marks.strike));
        setPressed(codeBtn, isMarkActive(state, fwmdSchema.marks.code));
        setPressed(linkBtn, isMarkActive(state, fwmdSchema.marks.link));

        const activeWs = getActiveWritingSystemFromState(state);
        setPressed(vBtn, activeWs?.via === 'v');
        setPressed(aBtn, activeWs?.via === 'a');
        setPressed(langBtn, !!(activeWs && !activeWs.via));
        langBtn.textContent = activeWs?.lang && !activeWs.via ? `${activeWs.lang} ▾` : 'Lang ▾';

        const start = view.coordsAtPos(sel.from);
        const end = view.coordsAtPos(sel.to);
        const win = doc.defaultView;
        const vw = win?.innerWidth ?? 1024;
        const centerX = (start.left + end.right) / 2;
        const estW = 330;
        const left = Math.max(8, Math.min(centerX - estW / 2, vw - estW - 8));
        const top = Math.max(8, start.top - 42);
        menuEl.style.left = `${left}px`;
        menuEl.style.top = `${top}px`;
        menuEl.hidden = false;
      };

      const onBlur = (e: FocusEvent) => {
        const next = e.relatedTarget as Node | null;
        if (next && (menuEl.contains(next) || wsDropdownEl.contains(next))) return;
        hide();
      };

      const onScroll = () => {
        if (!menuEl.hidden) hide();
      };

      const onDocKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && (!menuEl.hidden || !wsDropdownEl.hidden)) {
          suppressed = true;
          hide();
        }
      };

      const onDocMouseDown = (e: MouseEvent) => {
        const target = e.target as Node | null;
        if (
          !wsDropdownEl.hidden &&
          target &&
          !wsDropdownEl.contains(target) &&
          !menuEl.contains(target)
        ) {
          closeWsDropdown();
        }
      };

      const win = doc.defaultView;
      editorView.dom.addEventListener('blur', onBlur);
      win?.addEventListener('scroll', onScroll, true);
      doc.addEventListener('keydown', onDocKeyDown);
      doc.addEventListener('mousedown', onDocMouseDown);

      const unsubEditable = options.subscribeEditable?.(() => {
        if (!options.isEditable()) hide();
      });

      return {
        update(view, prevState) {
          if (!view.state.selection.eq(prevState.selection)) {
            suppressed = false;
          }
          updateView(view);
        },
        destroy() {
          unsubEditable?.();
          linkPopover?.destroy();
          editorView.dom.removeEventListener('blur', onBlur);
          win?.removeEventListener('scroll', onScroll, true);
          doc.removeEventListener('keydown', onDocKeyDown);
          doc.removeEventListener('mousedown', onDocMouseDown);
          menuEl.remove();
          wsDropdownEl.remove();
        },
      };
    },
  });
}
