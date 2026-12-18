import { redo, undo } from 'prosemirror-history';
import { type Command, Plugin, PluginKey } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import {
  type ActiveBlockType,
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  deleteColumn,
  deleteRow,
  deleteTable,
  getActiveBlockType,
  getAvailableWritingSystems,
  insertExampleGroup,
  insertGlossExample,
  insertHorizontalRule,
  insertLanguageSection,
  insertTable,
  isInTable,
  isMarkActive,
  setHeading,
  setParagraph,
  toggleBlockquote,
  toggleBold,
  toggleBulletList,
  toggleCode,
  toggleCodeBlock,
  toggleItalic,
  toggleOrderedList,
  toggleStrike,
  toggleWritingSystem,
} from '../commands.js';
import type { ToolbarMode, WritingSystemOverride } from '../host.js';
import { fwmdSchema } from '../schema.js';
import { getMetaDefaults } from '../ws-resolve.js';
import { type LinkPopoverHandle, openLinkPopover } from './link-popover.js';
import { getActiveWritingSystemFromState, getMetaFromState, wsDecorationsPluginKey } from './ws-decorations.js';
import { buildWsPickerDropdownContent, positionDropdown } from './ws-picker.js';

export const toolbarPluginKey = new PluginKey('fwmd-toolbar');

export interface ToolbarPluginOptions {
  mode: ToolbarMode;
  isEditable: () => boolean;
  subscribeEditable?: (cb: () => void) => () => void;
  getHostWs?: () => Record<string, WritingSystemOverride>;
}

const BLOCK_LABELS: Record<ActiveBlockType, string> = {
  paragraph: 'Paragraph',
  heading1: 'H1',
  heading2: 'H2',
  heading3: 'H3',
  heading4: 'H4',
  heading5: 'H5',
  heading6: 'H6',
  blockquote: 'Quote',
  code_block: 'Code',
};

export function toolbarPlugin(options: ToolbarPluginOptions): Plugin {
  if (options.mode === 'none') {
    return new Plugin({ key: toolbarPluginKey });
  }

  return new Plugin({
    key: toolbarPluginKey,
    view(editorView) {
      const doc = editorView.dom.ownerDocument;
      if (!doc || typeof doc.createElement !== 'function') {
        return {};
      }

      const toolbarEl = doc.createElement('div');
      toolbarEl.className = 'fwmd-toolbar';
      toolbarEl.setAttribute('role', 'toolbar');
      toolbarEl.setAttribute('aria-label', 'Formatting');

      const dropdownEl = doc.createElement('div');
      dropdownEl.className = 'fwmd-dropdown';
      dropdownEl.setAttribute('role', 'menu');
      dropdownEl.hidden = true;
      doc.body.appendChild(dropdownEl);

      let activeDropdown: string | null = null;
      let linkPopover: LinkPopoverHandle | null = null;

      const closeDropdown = () => {
        activeDropdown = null;
        dropdownEl.hidden = true;
      };

      const runCmd = (cmd: Command) => {
        closeDropdown();
        cmd(editorView.state, editorView.dispatch, editorView);
        editorView.focus();
      };

      const makeBtn = (opts: {
        label: string;
        title: string;
        ariaLabel: string;
        className?: string;
        onClick: (btn: HTMLButtonElement) => void;
      }): HTMLButtonElement => {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = opts.className ? `fwmd-tb-btn ${opts.className}` : 'fwmd-tb-btn';
        btn.textContent = opts.label;
        btn.title = opts.title;
        btn.setAttribute('aria-label', opts.ariaLabel);
        btn.addEventListener('mousedown', (e) => e.preventDefault());
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          opts.onClick(btn);
        });
        return btn;
      };

      const makeSep = () => {
        const sep = doc.createElement('span');
        sep.className = 'fwmd-tb-sep';
        sep.setAttribute('aria-hidden', 'true');
        return sep;
      };

      const appendDropdownAction = (
        label: string,
        shortcut: string | undefined,
        active: boolean,
        onRun: () => void,
      ) => {
        const item = doc.createElement('button');
        item.type = 'button';
        item.className = active ? 'fwmd-dropdown-item is-active' : 'fwmd-dropdown-item';
        const lSpan = doc.createElement('span');
        lSpan.textContent = label;
        item.appendChild(lSpan);
        if (shortcut) {
          const sSpan = doc.createElement('span');
          sSpan.className = 'fwmd-dropdown-meta';
          sSpan.textContent = shortcut;
          item.appendChild(sSpan);
        }
        item.addEventListener('mousedown', (e) => e.preventDefault());
        item.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          closeDropdown();
          onRun();
          editorView.focus();
        });
        dropdownEl.appendChild(item);
      };

      const openBlockMenu = (anchor: HTMLElement) => {
        if (activeDropdown === 'block') {
          closeDropdown();
          return;
        }
        activeDropdown = 'block';
        dropdownEl.textContent = '';
        const cur = getActiveBlockType(editorView.state);
        appendDropdownAction('Paragraph', 'Mod+Alt+0', cur === 'paragraph', () =>
          setParagraph()(editorView.state, editorView.dispatch, editorView),
        );
        appendDropdownAction('Heading 1', 'Mod+Alt+1', cur === 'heading1', () =>
          setHeading(1)(editorView.state, editorView.dispatch, editorView),
        );
        appendDropdownAction('Heading 2', 'Mod+Alt+2', cur === 'heading2', () =>
          setHeading(2)(editorView.state, editorView.dispatch, editorView),
        );
        appendDropdownAction('Heading 3', 'Mod+Alt+3', cur === 'heading3', () =>
          setHeading(3)(editorView.state, editorView.dispatch, editorView),
        );
        appendDropdownAction('Heading 4', 'Mod+Alt+4', cur === 'heading4', () =>
          setHeading(4)(editorView.state, editorView.dispatch, editorView),
        );
        appendDropdownAction('Quote', undefined, cur === 'blockquote', () =>
          toggleBlockquote()(editorView.state, editorView.dispatch, editorView),
        );
        appendDropdownAction('Code block', undefined, cur === 'code_block', () =>
          toggleCodeBlock()(editorView.state, editorView.dispatch, editorView),
        );
        positionDropdown(dropdownEl, anchor, doc, 210, 250);
        dropdownEl.hidden = false;
      };

      const openWsMenu = (anchor: HTMLElement) => {
        if (activeDropdown === 'ws') {
          closeDropdown();
          return;
        }
        activeDropdown = 'ws';
        buildWsPickerDropdownContent({
          doc,
          view: editorView,
          hostWs: options.getHostWs?.(),
          container: dropdownEl,
          onClose: closeDropdown,
        });
        positionDropdown(dropdownEl, anchor, doc, 250, 280);
        dropdownEl.hidden = false;
      };

      const openTableMenu = (anchor: HTMLElement) => {
        if (activeDropdown === 'table') {
          closeDropdown();
          return;
        }
        activeDropdown = 'table';
        dropdownEl.textContent = '';
        const inTable = isInTable(editorView.state);
        appendDropdownAction('Insert 3×3 table', undefined, false, () =>
          insertTable(3, 3)(editorView.state, editorView.dispatch, editorView),
        );
        if (inTable) {
          appendDropdownAction('+ Row above', undefined, false, () =>
            addRowBefore(editorView.state, editorView.dispatch),
          );
          appendDropdownAction('+ Row below', undefined, false, () =>
            addRowAfter(editorView.state, editorView.dispatch),
          );
          appendDropdownAction('Delete row', undefined, false, () =>
            deleteRow(editorView.state, editorView.dispatch),
          );
          appendDropdownAction('+ Col left', undefined, false, () =>
            addColumnBefore(editorView.state, editorView.dispatch),
          );
          appendDropdownAction('+ Col right', undefined, false, () =>
            addColumnAfter(editorView.state, editorView.dispatch),
          );
          appendDropdownAction('Delete col', undefined, false, () =>
            deleteColumn(editorView.state, editorView.dispatch),
          );
          appendDropdownAction('Delete table', undefined, false, () =>
            deleteTable(editorView.state, editorView.dispatch),
          );
        }
        positionDropdown(dropdownEl, anchor, doc, 200, inTable ? 280 : 60);
        dropdownEl.hidden = false;
      };

      const openSectionMenu = (anchor: HTMLElement) => {
        if (activeDropdown === 'section') {
          closeDropdown();
          return;
        }
        activeDropdown = 'section';
        dropdownEl.textContent = '';
        appendDropdownAction('Example group (:::)', undefined, false, () =>
          insertExampleGroup()(editorView.state, editorView.dispatch, editorView),
        );
        appendDropdownAction('Language section: Vernacular (.v)', undefined, false, () =>
          insertLanguageSection({ via: 'v' })(editorView.state, editorView.dispatch, editorView),
        );
        appendDropdownAction('Language section: Analysis (.a)', undefined, false, () =>
          insertLanguageSection({ via: 'a' })(editorView.state, editorView.dispatch, editorView),
        );
        const meta = getMetaFromState(editorView.state);
        const hostWs = options.getHostWs?.() ?? wsDecorationsPluginKey.getState(editorView.state)?.hostWs;
        for (const ws of getAvailableWritingSystems(meta, hostWs)) {
          const label = ws.name ? `${ws.name} (${ws.tag})` : ws.tag;
          appendDropdownAction(`Language section: ${label}`, undefined, false, () =>
            insertLanguageSection({ lang: ws.tag })(
              editorView.state,
              editorView.dispatch,
              editorView,
            ),
          );
        }
        positionDropdown(dropdownEl, anchor, doc, 260, 220);
        dropdownEl.hidden = false;
      };

      // Build toolbar controls
      const isCompact = options.mode === 'compact';

      const blockBtn = !isCompact
        ? makeBtn({
            label: 'Paragraph ▾',
            title: 'Block type',
            ariaLabel: 'Block type',
            className: 'fwmd-tb-dropdown-btn',
            onClick: (btn) => openBlockMenu(btn),
          })
        : null;

      const boldBtn = makeBtn({
        label: 'B',
        title: 'Bold (Mod+B)',
        ariaLabel: 'Bold',
        className: 'fwmd-tb-bold',
        onClick: () => runCmd(toggleBold()),
      });

      const italicBtn = makeBtn({
        label: 'I',
        title: 'Italic (Mod+I)',
        ariaLabel: 'Italic',
        className: 'fwmd-tb-italic',
        onClick: () => runCmd(toggleItalic()),
      });

      const strikeBtn = !isCompact
        ? makeBtn({
            label: 'S',
            title: 'Strikethrough (Mod+Shift+X)',
            ariaLabel: 'Strikethrough',
            className: 'fwmd-tb-strike',
            onClick: () => runCmd(toggleStrike()),
          })
        : null;

      const codeBtn = !isCompact
        ? makeBtn({
            label: '</>',
            title: 'Inline code (Mod+`)',
            ariaLabel: 'Inline code',
            className: 'fwmd-tb-mono',
            onClick: () => runCmd(toggleCode()),
          })
        : null;

      const linkBtn = makeBtn({
        label: 'Link',
        title: 'Insert or edit link',
        ariaLabel: 'Link',
        onClick: (btn) => {
          closeDropdown();
          linkPopover = openLinkPopover({ view: editorView, anchorEl: btn });
        },
      });

      const vBtn = makeBtn({
        label: 'V',
        title: 'Vernacular span (.v) (Mod+Shift+V)',
        ariaLabel: 'Vernacular writing system',
        onClick: () => runCmd(toggleWritingSystem({ via: 'v' })),
      });

      const aBtn = makeBtn({
        label: 'A',
        title: 'Analysis span (.a) (Mod+Shift+A)',
        ariaLabel: 'Analysis writing system',
        onClick: () => runCmd(toggleWritingSystem({ via: 'a' })),
      });

      const langBtn = makeBtn({
        label: 'Lang ▾',
        title: 'Choose writing system language',
        ariaLabel: 'Language writing system',
        className: 'fwmd-tb-dropdown-btn',
        onClick: (btn) => openWsMenu(btn),
      });

      const bulletBtn = makeBtn({
        label: '•',
        title: 'Bullet list (Mod+Shift+8)',
        ariaLabel: 'Bullet list',
        onClick: () => runCmd(toggleBulletList()),
      });

      const orderedBtn = !isCompact
        ? makeBtn({
            label: '1.',
            title: 'Numbered list (Mod+Shift+9)',
            ariaLabel: 'Numbered list',
            onClick: () => runCmd(toggleOrderedList()),
          })
        : null;

      const hrBtn = !isCompact
        ? makeBtn({
            label: '—',
            title: 'Insert divider (---)',
            ariaLabel: 'Insert divider',
            onClick: () => runCmd(insertHorizontalRule()),
          })
        : null;

      const tableBtn = !isCompact
        ? makeBtn({
            label: 'Table ▾',
            title: 'Table commands',
            ariaLabel: 'Table',
            className: 'fwmd-tb-dropdown-btn',
            onClick: (btn) => openTableMenu(btn),
          })
        : null;

      const glossBtn = makeBtn({
        label: 'Gloss',
        title: 'Insert interlinear gloss (Mod+Shift+G)',
        ariaLabel: 'Insert interlinear gloss',
        onClick: () => runCmd(insertGlossExample()),
      });

      const sectionBtn = !isCompact
        ? makeBtn({
            label: 'Section ▾',
            title: 'Insert example group or language section',
            ariaLabel: 'Section',
            className: 'fwmd-tb-dropdown-btn',
            onClick: (btn) => openSectionMenu(btn),
          })
        : null;

      const undoBtn = makeBtn({
        label: '↶',
        title: 'Undo (Mod+Z)',
        ariaLabel: 'Undo',
        onClick: () => runCmd(undo),
      });

      const redoBtn = makeBtn({
        label: '↷',
        title: 'Redo (Mod+Y)',
        ariaLabel: 'Redo',
        onClick: () => runCmd(redo),
      });

      if (blockBtn) {
        toolbarEl.appendChild(blockBtn);
        toolbarEl.appendChild(makeSep());
      }
      toolbarEl.appendChild(boldBtn);
      toolbarEl.appendChild(italicBtn);
      if (strikeBtn) toolbarEl.appendChild(strikeBtn);
      if (codeBtn) toolbarEl.appendChild(codeBtn);
      toolbarEl.appendChild(linkBtn);
      toolbarEl.appendChild(makeSep());
      toolbarEl.appendChild(vBtn);
      toolbarEl.appendChild(aBtn);
      toolbarEl.appendChild(langBtn);
      toolbarEl.appendChild(makeSep());
      toolbarEl.appendChild(bulletBtn);
      if (orderedBtn) toolbarEl.appendChild(orderedBtn);
      if (hrBtn) toolbarEl.appendChild(hrBtn);
      if (tableBtn) toolbarEl.appendChild(tableBtn);
      toolbarEl.appendChild(glossBtn);
      if (sectionBtn) toolbarEl.appendChild(sectionBtn);
      toolbarEl.appendChild(makeSep());
      toolbarEl.appendChild(undoBtn);
      toolbarEl.appendChild(redoBtn);

      const parent = editorView.dom.parentNode;
      if (parent) {
        parent.insertBefore(toolbarEl, editorView.dom);
      }

      const setPressed = (btn: HTMLButtonElement | null, active: boolean) => {
        if (!btn) return;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      };

      const syncState = (view: EditorView) => {
        const editable = options.isEditable();
        toolbarEl.hidden = !editable;
        if (!editable) {
          closeDropdown();
          linkPopover?.close();
          return;
        }

        const state = view.state;
        if (blockBtn) {
          blockBtn.textContent = `${BLOCK_LABELS[getActiveBlockType(state)]} ▾`;
        }
        setPressed(boldBtn, isMarkActive(state, fwmdSchema.marks.strong));
        setPressed(italicBtn, isMarkActive(state, fwmdSchema.marks.em));
        setPressed(strikeBtn, isMarkActive(state, fwmdSchema.marks.strike));
        setPressed(codeBtn, isMarkActive(state, fwmdSchema.marks.code));
        setPressed(linkBtn, isMarkActive(state, fwmdSchema.marks.link));

        const defaults = getMetaDefaults(getMetaFromState(state));
        vBtn.title = defaults.vernacular
          ? `Vernacular (.v: ${defaults.vernacular}) (Mod+Shift+V)`
          : 'Vernacular span (.v) (Mod+Shift+V)';
        aBtn.title = defaults.analysis
          ? `Analysis (.a: ${defaults.analysis}) (Mod+Shift+A)`
          : 'Analysis span (.a) (Mod+Shift+A)';

        const activeWs = getActiveWritingSystemFromState(state);
        setPressed(vBtn, activeWs?.via === 'v');
        setPressed(aBtn, activeWs?.via === 'a');
        setPressed(langBtn, !!(activeWs && !activeWs.via));
        if (activeWs?.lang && !activeWs.via) {
          langBtn.textContent = `${activeWs.lang} ▾`;
        } else {
          langBtn.textContent = 'Lang ▾';
        }

        const { $from } = state.selection;
        let inBullet = false;
        let inOrdered = false;
        for (let d = $from.depth; d >= 1; d--) {
          const n = $from.node(d).type.name;
          if (n === 'bullet_list') {
            inBullet = true;
            break;
          }
          if (n === 'ordered_list') {
            inOrdered = true;
            break;
          }
        }
        setPressed(bulletBtn, inBullet);
        setPressed(orderedBtn, inOrdered);
        setPressed(tableBtn, isInTable(state));

        undoBtn.disabled = !undo(state);
        redoBtn.disabled = !redo(state);
      };

      const onDocMouseDown = (e: MouseEvent) => {
        const target = e.target as Node | null;
        if (
          !dropdownEl.hidden &&
          target &&
          !dropdownEl.contains(target) &&
          !toolbarEl.contains(target)
        ) {
          closeDropdown();
        }
      };

      const onDocKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && !dropdownEl.hidden) {
          closeDropdown();
          editorView.focus();
        }
      };

      doc.addEventListener('mousedown', onDocMouseDown);
      doc.addEventListener('keydown', onDocKeyDown);

      const unsubEditable = options.subscribeEditable?.(() => syncState(editorView));
      syncState(editorView);

      return {
        update(view) {
          syncState(view);
        },
        destroy() {
          unsubEditable?.();
          closeDropdown();
          linkPopover?.destroy();
          doc.removeEventListener('mousedown', onDocMouseDown);
          doc.removeEventListener('keydown', onDocKeyDown);
          toolbarEl.remove();
          dropdownEl.remove();
        },
      };
    },
  });
}
