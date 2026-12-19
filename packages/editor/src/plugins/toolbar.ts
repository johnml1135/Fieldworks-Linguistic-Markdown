import { parseFrontMatter } from 'markdown-it-fwmd/ws';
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
  exitWritingSystem,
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
import type { EditorMode, ToolbarMode, WritingSystemOverride } from '../host.js';
import { highlightYaml } from '../highlight.js';
import { createHighlightedTextarea } from '../highlighted-textarea.js';
import { fwmdSchema } from '../schema.js';
import { getMetaDefaults } from '../ws-resolve.js';
import { type LinkPopoverHandle, openLinkPopover } from './link-popover.js';
import { createMenuSearchController, type MenuSearchController } from './menu-search.js';
import { formatShortcut } from './shortcut.js';
import {
  getActiveWritingSystemFromState,
  getMetaFromState,
  wsDecorationsPluginKey,
} from './ws-decorations.js';
import { buildWsPickerDropdownContent, positionDropdown } from './ws-picker.js';

export const toolbarPluginKey = new PluginKey('fwmd-toolbar');

export interface ToolbarPluginOptions {
  mode: ToolbarMode;
  getEditorMode?: () => EditorMode;
  setEditorMode?: (mode: EditorMode) => void;
  isEditable: () => boolean;
  subscribeEditable?: (cb: () => void) => () => void;
  getHostWs?: () => Record<string, WritingSystemOverride>;
}

interface ToolbarController {
  sync: () => void;
  openMenuSearch: () => void;
  setFormatRowOpen: (open: boolean) => void;
  toggleMetaDrawer: () => void;
}

const toolbarControllers = new WeakMap<EditorView, ToolbarController>();

export function syncToolbarOnView(view: EditorView): void {
  toolbarControllers.get(view)?.sync();
}

export function openMenuSearchOnView(view: EditorView): void {
  toolbarControllers.get(view)?.openMenuSearch();
}

export function setFormatRowOpenOnView(view: EditorView, open: boolean): void {
  toolbarControllers.get(view)?.setFormatRowOpen(open);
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

function createSearchIconSvg(doc: Document): SVGSVGElement | HTMLElement {
  if (typeof doc.createElementNS === 'function') {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', '13');
    svg.setAttribute('height', '13');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'fwmd-search-icon');
    const circle = doc.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', '7');
    circle.setAttribute('cy', '7');
    circle.setAttribute('r', '4.5');
    circle.setAttribute('fill', 'none');
    circle.setAttribute('stroke', 'currentColor');
    circle.setAttribute('stroke-width', '1.5');
    const line = doc.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', '10.5');
    line.setAttribute('y1', '10.5');
    line.setAttribute('x2', '14');
    line.setAttribute('y2', '14');
    line.setAttribute('stroke', 'currentColor');
    line.setAttribute('stroke-width', '1.5');
    line.setAttribute('stroke-linecap', 'round');
    svg.appendChild(circle);
    svg.appendChild(line);
    return svg;
  }
  const span = doc.createElement('span');
  span.textContent = '⌕';
  return span;
}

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

      const isCompact = options.mode === 'compact';
      const getEditorMode = options.getEditorMode ?? (() => 'rich' as EditorMode);
      const setEditorMode = options.setEditorMode ?? (() => {});

      const toolbarEl = doc.createElement('div');
      toolbarEl.className = isCompact ? 'fwmd-toolbar is-compact' : 'fwmd-toolbar';
      toolbarEl.setAttribute('role', 'toolbar');
      toolbarEl.setAttribute('aria-label', 'Formatting');

      const mainRow = doc.createElement('div');
      mainRow.className = 'fwmd-toolbar-main';
      const leftGroup = doc.createElement('div');
      leftGroup.className = 'fwmd-toolbar-left';
      const rightGroup = doc.createElement('div');
      rightGroup.className = 'fwmd-toolbar-right';
      mainRow.appendChild(leftGroup);
      if (!isCompact) {
        mainRow.appendChild(rightGroup);
      }

      const formatRow = doc.createElement('div');
      formatRow.className = 'fwmd-toolbar-format-row';
      formatRow.hidden = true;

      const formatInlineGroup = doc.createElement('div');
      formatInlineGroup.className = 'fwmd-toolbar-format-inline';
      const narrowToolsRow = doc.createElement('div');
      narrowToolsRow.className = 'fwmd-toolbar-narrow-tools';
      narrowToolsRow.hidden = true;

      formatRow.appendChild(formatInlineGroup);
      if (!isCompact) {
        formatRow.appendChild(narrowToolsRow);
      }

      const metaDrawer = doc.createElement('div');
      metaDrawer.className = 'fwmd-toolbar-meta-drawer';
      metaDrawer.hidden = true;

      toolbarEl.appendChild(mainRow);
      toolbarEl.appendChild(formatRow);
      if (!isCompact) {
        toolbarEl.appendChild(metaDrawer);
      }

      const dropdownEl = doc.createElement('div');
      dropdownEl.className = 'fwmd-dropdown';
      dropdownEl.setAttribute('role', 'menu');
      dropdownEl.hidden = true;
      doc.body.appendChild(dropdownEl);

      let activeDropdown: string | null = null;
      let formatRowOpen = false;
      let metaDrawerOpen = false;
      let linkPopover: LinkPopoverHandle | null = null;
      let lastCommittedMetaRaw = '';

      const closeDropdown = () => {
        activeDropdown = null;
        dropdownEl.hidden = true;
      };

      const runCmd = (cmd: Command) => {
        if (!options.isEditable()) return;
        closeDropdown();
        cmd(editorView.state, editorView.dispatch, editorView);
        editorView.focus();
      };

      const makeBtn = (opts: {
        label?: string;
        title: string;
        ariaLabel: string;
        className?: string;
        onClick: (btn: HTMLButtonElement) => void;
      }): HTMLButtonElement => {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = opts.className ? `fwmd-tb-btn ${opts.className}` : 'fwmd-tb-btn';
        if (opts.label !== undefined) btn.textContent = opts.label;
        btn.title = formatShortcut(opts.title);
        btn.setAttribute('aria-label', opts.ariaLabel);
        btn.addEventListener('mousedown', (e) => e.preventDefault());
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!options.isEditable()) return;
          opts.onClick(btn);
        });
        return btn;
      };

      const makeSep = (desktopOnly = false) => {
        const sep = doc.createElement('span');
        sep.className = desktopOnly ? 'fwmd-tb-sep fwmd-tb-desktop-only' : 'fwmd-tb-sep';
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
          sSpan.textContent = formatShortcut(shortcut);
          item.appendChild(sSpan);
        }
        item.addEventListener('mousedown', (e) => e.preventDefault());
        item.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          closeDropdown();
          if (!options.isEditable()) return;
          onRun();
          editorView.focus();
        });
        dropdownEl.appendChild(item);
      };

      const openBlockMenu = (anchor: HTMLElement) => {
        if (!options.isEditable()) return;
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
        if (!options.isEditable()) return;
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
        if (!options.isEditable()) return;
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
        if (!options.isEditable()) return;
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
        const hostWs =
          options.getHostWs?.() ?? wsDecorationsPluginKey.getState(editorView.state)?.hostWs;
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

      // Menu search pill (Full mode)
      let searchBtn: HTMLButtonElement | null = null;
      let menuSearch: MenuSearchController | null = null;

      if (!isCompact) {
        searchBtn = doc.createElement('button');
        searchBtn.type = 'button';
        searchBtn.className = 'fwmd-tb-btn fwmd-menu-search-trigger';
        searchBtn.title = 'Search menus (Alt+/)';
        searchBtn.setAttribute('aria-label', 'Search menus');
        searchBtn.appendChild(createSearchIconSvg(doc));
        const lbl = doc.createElement('span');
        lbl.className = 'fwmd-menus-label';
        lbl.textContent = 'Menus';
        const kbd = doc.createElement('kbd');
        kbd.className = 'fwmd-kbd';
        kbd.textContent = 'Alt+/';
        searchBtn.appendChild(lbl);
        searchBtn.appendChild(kbd);

        searchBtn.addEventListener('mousedown', (e) => e.preventDefault());
        searchBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          closeDropdown();
          menuSearch?.open(searchBtn ?? undefined);
        });
      }

      // Primary row buttons
      const undoBtn = makeBtn({
        label: '↶',
        title: 'Undo (Mod+Z)',
        ariaLabel: 'Undo',
        className: 'fwmd-tb-desktop-only',
        onClick: () => runCmd(undo),
      });

      const redoBtn = makeBtn({
        label: '↷',
        title: 'Redo (Mod+Y)',
        ariaLabel: 'Redo',
        className: 'fwmd-tb-desktop-only',
        onClick: () => runCmd(redo),
      });

      const aaBtn = makeBtn({
        label: 'Aa',
        title: 'Formatting options',
        ariaLabel: 'Formatting options',
        className: 'fwmd-tb-aa',
        onClick: () => {
          closeDropdown();
          formatRowOpen = !formatRowOpen;
          syncState(editorView);
        },
      });
      aaBtn.setAttribute('aria-expanded', 'false');

      const blockBtn = !isCompact
        ? makeBtn({
            label: 'Paragraph ▾',
            title: 'Block type',
            ariaLabel: 'Block type',
            className: 'fwmd-tb-dropdown-btn fwmd-tb-desktop-only',
            onClick: (btn) => openBlockMenu(btn),
          })
        : null;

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
        title: 'Choose writing system language',
        ariaLabel: 'Language writing system',
        className: 'fwmd-tb-dropdown-btn',
        onClick: (btn) => openWsMenu(btn),
      });
      const langLongSpan = doc.createElement('span');
      langLongSpan.className = 'fwmd-label-full';
      langLongSpan.textContent = 'Lang';
      const GLOBE_SVG =
        '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true" style="vertical-align:-2px"><circle cx="8" cy="8" r="6.2"/><ellipse cx="8" cy="8" rx="2.9" ry="6.2"/><path d="M2 8h12M3 4.8h10M3 11.2h10"/></svg>';
      const langShortSpan = doc.createElement('span');
      langShortSpan.className = 'fwmd-label-short';
      langShortSpan.innerHTML = GLOBE_SVG;
      const langCaretSpan = doc.createElement('span');
      langCaretSpan.textContent = ' ▾';
      langBtn.appendChild(langLongSpan);
      langBtn.appendChild(langShortSpan);
      langBtn.appendChild(langCaretSpan);

      const tableBtn = !isCompact
        ? makeBtn({
            label: 'Table ▾',
            title: 'Table commands',
            ariaLabel: 'Table',
            className: 'fwmd-tb-dropdown-btn fwmd-tb-desktop-only',
            onClick: (btn) => openTableMenu(btn),
          })
        : null;

      const glossBtn = makeBtn({
        label: 'Gloss',
        title: 'Insert interlinear gloss (Mod+Shift+G)',
        ariaLabel: 'Insert interlinear gloss',
        className: isCompact ? undefined : 'fwmd-tb-desktop-only',
        onClick: () => runCmd(insertGlossExample()),
      });

      const sectionBtn = !isCompact
        ? makeBtn({
            label: 'Section ▾',
            title: 'Insert example group or language section',
            ariaLabel: 'Section',
            className: 'fwmd-tb-dropdown-btn fwmd-tb-desktop-only',
            onClick: (btn) => openSectionMenu(btn),
          })
        : null;

      // Secondary formatting row buttons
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

      const strikeBtn = makeBtn({
        label: 'S',
        title: 'Strikethrough (Mod+Shift+X)',
        ariaLabel: 'Strikethrough',
        className: 'fwmd-tb-strike',
        onClick: () => runCmd(toggleStrike()),
      });

      const codeBtn = makeBtn({
        label: '</>',
        title: 'Inline code (Mod+`)',
        ariaLabel: 'Inline code',
        className: 'fwmd-tb-mono',
        onClick: () => runCmd(toggleCode()),
      });

      const linkBtn = makeBtn({
        label: 'Link',
        title: 'Insert or edit link',
        ariaLabel: 'Link',
        onClick: (btn) => {
          closeDropdown();
          linkPopover = openLinkPopover({ view: editorView, anchorEl: btn });
        },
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

      const quoteBtn = !isCompact
        ? makeBtn({
            label: '❝',
            title: 'Blockquote',
            ariaLabel: 'Blockquote',
            onClick: () => runCmd(toggleBlockquote()),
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

      const plainBtn = !isCompact
        ? makeBtn({
            label: 'Plain',
            title: 'Exit writing-system span (Mod+Shift+Space / Esc)',
            ariaLabel: 'Exit writing-system span',
            onClick: () => runCmd(exitWritingSystem()),
          })
        : null;

      // Mode segmented pill & Meta button (Full mode)
      const modePill = doc.createElement('div');
      modePill.className = 'fwmd-mode-pill';
      modePill.setAttribute('role', 'radiogroup');
      modePill.setAttribute('aria-label', 'Editor view mode');

      const makeModeBtn = (
        mode: EditorMode,
        fullLabel: string,
        shortLabel: string,
        title: string,
      ): HTMLButtonElement => {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'fwmd-mode-btn';
        btn.setAttribute('role', 'radio');
        btn.setAttribute('aria-checked', 'false');
        btn.title = title;
        if (fullLabel === shortLabel) {
          btn.textContent = fullLabel;
        } else {
          const full = doc.createElement('span');
          full.className = 'fwmd-label-full';
          full.textContent = fullLabel;
          const short = doc.createElement('span');
          short.className = 'fwmd-label-short';
          short.textContent = shortLabel;
          btn.appendChild(full);
          btn.appendChild(short);
        }
        btn.addEventListener('mousedown', (e) => e.preventDefault());
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          closeDropdown();
          setEditorMode(mode);
        });
        return btn;
      };

      const richBtn = makeModeBtn('rich', 'Rich', 'Rich', 'WYSIWYG everywhere');
      const currentBtn = makeModeBtn(
        'current',
        'Current',
        'Cur',
        'Show Markdown for the active paragraph',
      );
      const sourceBtn = makeModeBtn('source', 'Source', 'Src', 'Edit full Markdown source');
      modePill.appendChild(richBtn);
      modePill.appendChild(currentBtn);
      modePill.appendChild(sourceBtn);

      const metaBtn = !isCompact
        ? makeBtn({
            label: 'Meta',
            title: 'FWMD metadata',
            ariaLabel: 'Document metadata',
            className: 'fwmd-tb-meta',
            onClick: () => {
              closeDropdown();
              metaDrawerOpen = !metaDrawerOpen;
              syncState(editorView);
            },
          })
        : null;
      metaBtn?.setAttribute('aria-expanded', 'false');

      // Meta drawer DOM
      const metaHeader = doc.createElement('div');
      metaHeader.className = 'fwmd-meta-header';
      const metaBadge = doc.createElement('span');
      metaBadge.className = 'fwmd-fm-badge';
      metaBadge.textContent = 'FWMD';
      const metaSummary = doc.createElement('span');
      metaSummary.className = 'fwmd-meta-summary';
      metaHeader.appendChild(metaBadge);
      metaHeader.appendChild(metaSummary);

      const syncMetaSummary = (raw: string) => {
        const parsedFm = raw ? parseFrontMatter(raw).frontMatter : null;
        const v =
          parsedFm && typeof parsedFm['vernacular'] === 'string' && parsedFm['vernacular']
            ? parsedFm['vernacular']
            : '—';
        const a =
          parsedFm && typeof parsedFm['analysis'] === 'string' && parsedFm['analysis']
            ? parsedFm['analysis']
            : '—';
        metaSummary.textContent = ` · Vernacular: ${v} · Analysis: ${a}`;
        if (metaBtn) {
          metaBtn.title = `FWMD metadata · Vernacular: ${v} · Analysis: ${a}`;
        }
      };

      const metaHandle = createHighlightedTextarea({
        doc,
        className: 'fwmd-meta-textarea',
        autoResize: true,
        minRows: 4,
        placeholder: '---\nfwmd: 1\nvernacular: \nanalysis: \n---',
        highlight: highlightYaml,
        onInput(val) {
          if (!options.isEditable()) return;
          lastCommittedMetaRaw = val;
          syncMetaSummary(val);

          const docNode = editorView.state.doc;
          const hasFm = docNode.childCount > 0 && docNode.child(0).type.name === 'front_matter';
          if (hasFm) {
            const fmNode = docNode.child(0);
            if (val === fmNode.attrs.raw) return;
            editorView.dispatch(
              editorView.state.tr.setNodeMarkup(0, undefined, { ...fmNode.attrs, raw: val }),
            );
          } else if (val.trim().length > 0) {
            const fmNode = fwmdSchema.nodes.front_matter.create({ raw: val });
            editorView.dispatch(editorView.state.tr.insert(0, fmNode));
          }
        },
      });

      metaDrawer.appendChild(metaHeader);
      metaDrawer.appendChild(metaHandle.wrapper);

      // Desktop slots for responsive relocation (no duplicated button instances)
      const desktopHistorySlot = doc.createElement('span');
      desktopHistorySlot.className = 'fwmd-tb-slot';
      const desktopBlockSlot = doc.createElement('span');
      desktopBlockSlot.className = 'fwmd-tb-slot';
      const desktopInsertSlot = doc.createElement('span');
      desktopInsertSlot.className = 'fwmd-tb-slot';

      const narrowSep1 = makeSep(false);
      const narrowSep2 = makeSep(false);
      let isNarrowLayout = false;

      const applyResponsivePlacement = (narrow: boolean) => {
        if (isCompact) return;
        if (narrow === isNarrowLayout) return;
        isNarrowLayout = narrow;
        if (narrow) {
          narrowToolsRow.textContent = '';
          narrowToolsRow.appendChild(undoBtn);
          narrowToolsRow.appendChild(redoBtn);
          if (blockBtn) {
            narrowToolsRow.appendChild(narrowSep1);
            narrowToolsRow.appendChild(blockBtn);
          }
          if (tableBtn || glossBtn || sectionBtn) {
            narrowToolsRow.appendChild(narrowSep2);
            if (tableBtn) narrowToolsRow.appendChild(tableBtn);
            narrowToolsRow.appendChild(glossBtn);
            if (sectionBtn) narrowToolsRow.appendChild(sectionBtn);
          }
          narrowToolsRow.hidden = false;
        } else {
          narrowToolsRow.hidden = true;
          desktopHistorySlot.appendChild(undoBtn);
          desktopHistorySlot.appendChild(redoBtn);
          if (blockBtn) desktopBlockSlot.appendChild(blockBtn);
          if (tableBtn) desktopInsertSlot.appendChild(tableBtn);
          desktopInsertSlot.appendChild(glossBtn);
          if (sectionBtn) desktopInsertSlot.appendChild(sectionBtn);
        }
      };

      // Assemble primary & secondary rows
      if (isCompact) {
        leftGroup.appendChild(aaBtn);
        leftGroup.appendChild(makeSep());
        leftGroup.appendChild(vBtn);
        leftGroup.appendChild(aBtn);
        leftGroup.appendChild(langBtn);
        leftGroup.appendChild(makeSep());
        leftGroup.appendChild(glossBtn);
        leftGroup.appendChild(makeSep());
        leftGroup.appendChild(undoBtn);
        leftGroup.appendChild(redoBtn);

        formatInlineGroup.appendChild(boldBtn);
        formatInlineGroup.appendChild(italicBtn);
        formatInlineGroup.appendChild(strikeBtn);
        formatInlineGroup.appendChild(codeBtn);
        formatInlineGroup.appendChild(linkBtn);
        formatInlineGroup.appendChild(makeSep());
        formatInlineGroup.appendChild(bulletBtn);
      } else {
        if (searchBtn) {
          leftGroup.appendChild(searchBtn);
          leftGroup.appendChild(makeSep(true));
        }
        desktopHistorySlot.appendChild(undoBtn);
        desktopHistorySlot.appendChild(redoBtn);
        leftGroup.appendChild(desktopHistorySlot);
        leftGroup.appendChild(makeSep(true));
        leftGroup.appendChild(aaBtn);
        if (blockBtn) desktopBlockSlot.appendChild(blockBtn);
        leftGroup.appendChild(desktopBlockSlot);
        leftGroup.appendChild(vBtn);
        leftGroup.appendChild(aBtn);
        leftGroup.appendChild(langBtn);
        leftGroup.appendChild(makeSep(true));
        if (tableBtn) desktopInsertSlot.appendChild(tableBtn);
        desktopInsertSlot.appendChild(glossBtn);
        if (sectionBtn) desktopInsertSlot.appendChild(sectionBtn);
        leftGroup.appendChild(desktopInsertSlot);

        rightGroup.appendChild(modePill);
        if (metaBtn) rightGroup.appendChild(metaBtn);

        formatInlineGroup.appendChild(boldBtn);
        formatInlineGroup.appendChild(italicBtn);
        formatInlineGroup.appendChild(strikeBtn);
        formatInlineGroup.appendChild(codeBtn);
        formatInlineGroup.appendChild(linkBtn);
        formatInlineGroup.appendChild(makeSep());
        formatInlineGroup.appendChild(bulletBtn);
        if (orderedBtn) formatInlineGroup.appendChild(orderedBtn);
        if (quoteBtn) formatInlineGroup.appendChild(quoteBtn);
        if (hrBtn) formatInlineGroup.appendChild(hrBtn);
        if (plainBtn) {
          formatInlineGroup.appendChild(makeSep());
          formatInlineGroup.appendChild(plainBtn);
        }
      }

      const parent = editorView.dom.parentNode as HTMLElement | null;
      if (parent) {
        parent.insertBefore(toolbarEl, editorView.dom);
      }

      let resizeObserver: ResizeObserver | null = null;
      if (!isCompact && parent && typeof ResizeObserver === 'function') {
        const initialW = parent.getBoundingClientRect?.().width ?? 0;
        if (initialW > 0) {
          applyResponsivePlacement(initialW <= 680);
        }
        resizeObserver = new ResizeObserver((entries) => {
          for (const entry of entries) {
            if (entry.contentRect.width > 0) {
              applyResponsivePlacement(entry.contentRect.width <= 680);
            }
          }
        });
        resizeObserver.observe(parent);
      }

      const formatAndInsertButtons: (HTMLButtonElement | null)[] = [
        undoBtn,
        redoBtn,
        aaBtn,
        blockBtn,
        vBtn,
        aBtn,
        langBtn,
        tableBtn,
        glossBtn,
        sectionBtn,
        boldBtn,
        italicBtn,
        strikeBtn,
        codeBtn,
        linkBtn,
        bulletBtn,
        orderedBtn,
        quoteBtn,
        hrBtn,
        plainBtn,
        metaBtn,
      ];

      const setPressed = (btn: HTMLButtonElement | null, active: boolean) => {
        if (!btn) return;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      };

      const syncState = (view: EditorView) => {
        const editable = options.isEditable();
        toolbarEl.hidden = !editable;
        metaHandle.setReadOnly(!editable);
        if (!editable) {
          for (const b of formatAndInsertButtons) {
            if (b) b.disabled = true;
          }
          if (searchBtn) searchBtn.disabled = true;
          closeDropdown();
          linkPopover?.close();
          menuSearch?.close();
          return;
        }
        if (searchBtn) searchBtn.disabled = false;

        const editorMode = getEditorMode();
        const isSourceMode = editorMode === 'source';

        if (isSourceMode) {
          formatRowOpen = false;
          metaDrawerOpen = false;
          closeDropdown();
          linkPopover?.close();
        }

        formatRow.hidden = !formatRowOpen || isSourceMode;
        aaBtn.classList.toggle('is-active', formatRowOpen && !isSourceMode);
        aaBtn.setAttribute('aria-expanded', formatRowOpen && !isSourceMode ? 'true' : 'false');

        if (!isCompact) {
          metaDrawer.hidden = !metaDrawerOpen || isSourceMode;
          metaBtn?.classList.toggle('is-active', metaDrawerOpen && !isSourceMode);
          metaBtn?.setAttribute(
            'aria-expanded',
            metaDrawerOpen && !isSourceMode ? 'true' : 'false',
          );

          const updateModeBtn = (btn: HTMLButtonElement, active: boolean) => {
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-checked', active ? 'true' : 'false');
          };
          updateModeBtn(richBtn, editorMode === 'rich');
          updateModeBtn(currentBtn, editorMode === 'current');
          updateModeBtn(sourceBtn, editorMode === 'source');
        }

        for (const b of formatAndInsertButtons) {
          if (b) b.disabled = isSourceMode;
        }

        const state = view.state;
        const fmNode =
          state.doc.childCount > 0 && state.doc.child(0).type.name === 'front_matter'
            ? state.doc.child(0)
            : null;
        const fmRaw = fmNode ? String(fmNode.attrs.raw || '') : '';
        if (fmRaw !== lastCommittedMetaRaw) {
          lastCommittedMetaRaw = fmRaw;
          metaHandle.setValue(fmRaw);
        }
        if (!metaDrawer.hidden) {
          metaHandle.autoSize();
        }
        syncMetaSummary(fmRaw);

        if (isSourceMode) return;

        if (blockBtn) {
          blockBtn.textContent = `${BLOCK_LABELS[getActiveBlockType(state)]} ▾`;
        }
        setPressed(boldBtn, isMarkActive(state, fwmdSchema.marks.strong));
        setPressed(italicBtn, isMarkActive(state, fwmdSchema.marks.em));
        setPressed(strikeBtn, isMarkActive(state, fwmdSchema.marks.strike));
        setPressed(codeBtn, isMarkActive(state, fwmdSchema.marks.code));
        setPressed(linkBtn, isMarkActive(state, fwmdSchema.marks.link));

        const defaults = getMetaDefaults(getMetaFromState(state));
        vBtn.title = formatShortcut(
          defaults.vernacular
            ? `Vernacular (.v: ${defaults.vernacular}) (Mod+Shift+V)`
            : 'Vernacular span (.v) (Mod+Shift+V)',
        );
        aBtn.title = formatShortcut(
          defaults.analysis
            ? `Analysis (.a: ${defaults.analysis}) (Mod+Shift+A)`
            : 'Analysis span (.a) (Mod+Shift+A)',
        );

        const activeWs = getActiveWritingSystemFromState(state);
        setPressed(vBtn, activeWs?.via === 'v');
        setPressed(aBtn, activeWs?.via === 'a');
        setPressed(langBtn, !!(activeWs && !activeWs.via));
        if (activeWs?.lang && !activeWs.via) {
          langLongSpan.textContent = activeWs.lang;
          langShortSpan.textContent = activeWs.lang;
        } else {
          langLongSpan.textContent = 'Lang';
          langShortSpan.innerHTML = GLOBE_SVG;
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
        setPressed(quoteBtn, getActiveBlockType(state) === 'blockquote');
        setPressed(tableBtn, isInTable(state));

        undoBtn.disabled = !undo(state);
        redoBtn.disabled = !redo(state);
      };

      if (!isCompact) {
        menuSearch = createMenuSearchController({
          doc,
          view: editorView,
          getDefaultAnchor: () => searchBtn,
          getContext: () => ({
            hostWs: options.getHostWs?.(),
            mode: getEditorMode(),
            setMode: (next) => setEditorMode(next),
            toggleFormatRow: () => {
              formatRowOpen = !formatRowOpen;
              syncState(editorView);
            },
            toggleMetaDrawer: () => {
              metaDrawerOpen = !metaDrawerOpen;
              syncState(editorView);
            },
            openLink: () => {
              if (!options.isEditable()) return;
              const linkRect = linkBtn.getBoundingClientRect();
              const aaRect = aaBtn.getBoundingClientRect();
              const anchorEl =
                linkRect.width > 0 || linkRect.height > 0
                  ? linkBtn
                  : aaRect.width > 0 || aaRect.height > 0
                    ? aaBtn
                    : toolbarEl;
              linkPopover = openLinkPopover({ view: editorView, anchorEl });
            },
          }),
        });
      }

      const controller: ToolbarController = {
        sync: () => syncState(editorView),
        openMenuSearch: () => {
          closeDropdown();
          menuSearch?.open(searchBtn ?? undefined);
        },
        setFormatRowOpen: (open: boolean) => {
          formatRowOpen = open;
          syncState(editorView);
        },
        toggleMetaDrawer: () => {
          metaDrawerOpen = !metaDrawerOpen;
          syncState(editorView);
        },
      };
      toolbarControllers.set(editorView, controller);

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
          resizeObserver?.disconnect();
          toolbarControllers.delete(editorView);
          unsubEditable?.();
          closeDropdown();
          linkPopover?.destroy();
          menuSearch?.destroy();
          metaHandle.destroy();
          doc.removeEventListener('mousedown', onDocMouseDown);
          doc.removeEventListener('keydown', onDocKeyDown);
          toolbarEl.remove();
          dropdownEl.remove();
        },
      };
    },
  });
}
