import { baseKeymap, chainCommands, exitCode, toggleMark } from 'prosemirror-commands';
import { dropCursor } from 'prosemirror-dropcursor';
import { gapCursor } from 'prosemirror-gapcursor';
import { history, redo, undo } from 'prosemirror-history';
import { inputRules, textblockTypeInputRule, wrappingInputRule } from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import { liftListItem, sinkListItem, splitListItem } from 'prosemirror-schema-list';
import {
  EditorState,
  NodeSelection,
  Selection,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import type { Node as PmNode } from 'prosemirror-model';
import { goToNextCell, tableEditing } from 'prosemirror-tables';
import { EditorView } from 'prosemirror-view';
import { exitWritingSystem, insertGlossExample, toggleWritingSystem } from './commands.js';
import type {
  ActiveSpanInfo,
  EditorDiagnostic,
  FwmdEditor,
  FwmdEditorHost,
  ToggleWritingSystemOptions,
  WritingSystemOverride,
} from './host.js';
import { CustomBlockNodeView } from './nodeviews/custom-block-nodeview.js';
import { FrontMatterNodeView } from './nodeviews/front-matter-nodeview.js';
import { GlossNodeView } from './nodeviews/gloss-nodeview.js';
import { parseFwmd, type ParsedDoc } from './parse.js';
import { diagnosticsPlugin, setDiagnosticsMeta } from './plugins/diagnostics.js';
import { exampleNumbersPlugin } from './plugins/example-numbers.js';
import {
  getActiveWritingSystemFromState,
  setWritingSystemsMeta,
  wsDecorationsPlugin,
} from './plugins/ws-decorations.js';
import { fwmdSchema } from './schema.js';
import { serializeFwmd, type SerializePrev, type TextChange } from './serialize.js';

const APPLY_EDITS_META = 'fwmd-apply-edits';

function buildFwmdInputRules() {
  return inputRules({
    rules: [
      textblockTypeInputRule(/^(#{1,6})\s$/, fwmdSchema.nodes.heading, (match) => ({
        level: match[1].length,
      })),
      wrappingInputRule(/^\s*>\s$/, fwmdSchema.nodes.blockquote),
      wrappingInputRule(/^\s*([-+*])\s$/, fwmdSchema.nodes.bullet_list, (match) => ({
        bullet: match[1],
      })),
      wrappingInputRule(
        /^(\d+)\.\s$/,
        fwmdSchema.nodes.ordered_list,
        (match) => ({ order: +match[1] }),
        (match, node) => node.childCount + node.attrs.order === +match[1],
      ),
      textblockTypeInputRule(/^```([a-zA-Z0-9_-]*)\s$/, fwmdSchema.nodes.code_block, (match) => ({
        info: match[1] || '',
        fence: '```',
      })),
    ],
  });
}

function buildFwmdKeymap() {
  const hardBreakCmd = chainCommands(exitCode, (state, dispatch) => {
    const hb = fwmdSchema.nodes.hard_break;
    if (!hb) return false;
    if (dispatch) {
      dispatch(state.tr.replaceSelectionWith(hb.create()).scrollIntoView());
    }
    return true;
  });

  return keymap({
    'Mod-z': undo,
    'Mod-y': redo,
    'Mod-Shift-z': redo,
    'Mod-b': toggleMark(fwmdSchema.marks.strong),
    'Mod-i': toggleMark(fwmdSchema.marks.em),
    'Mod-`': toggleMark(fwmdSchema.marks.code),
    Enter: splitListItem(fwmdSchema.nodes.list_item),
    'Shift-Enter': hardBreakCmd,
    Tab: chainCommands(goToNextCell(1), sinkListItem(fwmdSchema.nodes.list_item)),
    'Shift-Tab': chainCommands(goToNextCell(-1), liftListItem(fwmdSchema.nodes.list_item)),
    'Mod-Shift-g': insertGlossExample(),
  });
}

function applyTextChanges(src: string, changes: readonly TextChange[]): string {
  const sorted = [...changes].sort((a, b) => b.from - a.from);
  let out = src;
  for (const c of sorted) {
    out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  }
  return out;
}

export interface EditorStateOptions {
  hostWs?: Record<string, WritingSystemOverride>;
  onActiveWritingSystemChange?: (info: ActiveSpanInfo | null) => void;
  getSourceMap?: () => import('./source-map.js').SourceMap | null;
  isEditable?: () => boolean;
  getHover?: FwmdEditorHost['getHover'];
  getCodeActions?: FwmdEditorHost['getCodeActions'];
  applyEdits?: (edits: TextChange[]) => void;
}

export function createFwmdEditorState(
  docNode: PmNode,
  options: EditorStateOptions = {},
): EditorState {
  const plugins = [
    history(),
    buildFwmdInputRules(),
    buildFwmdKeymap(),
    keymap(baseKeymap),
    dropCursor(),
    gapCursor(),
    tableEditing(),
    wsDecorationsPlugin({
      initialHostWs: options.hostWs,
      onActiveWritingSystemChange: options.onActiveWritingSystemChange,
    }),
    exampleNumbersPlugin(),
    diagnosticsPlugin({
      getSourceMap: options.getSourceMap,
      isEditable: options.isEditable,
      getHover: options.getHover,
      getCodeActions: options.getCodeActions,
      applyEdits: options.applyEdits,
    }),
  ];

  return EditorState.create({
    schema: fwmdSchema,
    doc: docNode,
    plugins,
  });
}

export function createFwmdEditor(
  container: HTMLElement,
  initialText: string,
  host: FwmdEditorHost = {},
): FwmdEditor {
  const doc = container.ownerDocument;
  let currentText = initialText;
  let isEditable = host.editable !== false;
  let hostWs: Record<string, WritingSystemOverride> = { ...(host.writingSystems || {}) };
  let version = 0;
  let destroyed = false;

  let prevSerialize: SerializePrev | null = null;
  let view: EditorView | null = null;
  let errorBannerEl: HTMLElement | null = null;
  const editableListeners = new Set<() => void>();

  const subscribeEditable = (cb: () => void): (() => void) => {
    editableListeners.add(cb);
    return () => {
      editableListeners.delete(cb);
    };
  };

  const clearErrorBanner = () => {
    if (errorBannerEl) {
      errorBannerEl.remove();
      errorBannerEl = null;
    }
  };

  const showErrorBanner = (message: string) => {
    clearErrorBanner();
    const banner = doc.createElement('div');
    banner.className = 'fwmd-error-banner';
    const title = doc.createElement('strong');
    title.textContent = message;
    const hint = doc.createElement('p');
    hint.textContent = 'Resolve the conflict in plain-text mode before editing visually.';
    banner.appendChild(title);
    banner.appendChild(hint);
    container.appendChild(banner);
    errorBannerEl = banner;
  };

  const reportError = (parsed: { reason: string; message: string; line?: number }) => {
    if (host.onError) {
      clearErrorBanner();
      host.onError({
        reason: parsed.reason,
        message: parsed.message,
        line: parsed.line,
      });
    } else {
      showErrorBanner(parsed.message);
    }
  };

  const destroyView = () => {
    if (view) {
      view.destroy();
      view = null;
    }
  };

  const createEditorState = (docNode: PmNode): EditorState =>
    createFwmdEditorState(docNode, {
      hostWs,
      onActiveWritingSystemChange: host.onActiveWritingSystemChange,
      getSourceMap: () => prevSerialize?.sourceMap ?? null,
      isEditable: () => isEditable,
      getHover: host.getHover,
      getCodeActions: host.getCodeActions,
      applyEdits: (edits) => editor.applyEdits(edits),
    });

  const mountView = (parsed: ParsedDoc) => {
    clearErrorBanner();
    destroyView();
    prevSerialize = parsed;

    const state = createEditorState(parsed.doc);

    view = new EditorView(container, {
      state,
      editable: () => isEditable,
      attributes: {
        class: 'fwmd-pm',
        spellcheck: host.spellcheck ? 'true' : 'false',
      },
      nodeViews: {
        gloss_block: (node, editorView, getPos, decorations) =>
          new GlossNodeView(
            node,
            editorView,
            getPos,
            host,
            () => isEditable,
            decorations,
            subscribeEditable,
          ),
        front_matter: (node, editorView, getPos) =>
          new FrontMatterNodeView(node, editorView, getPos, () => isEditable, subscribeEditable),
        code_block: (node, editorView, getPos) =>
          new CustomBlockNodeView(
            node,
            editorView,
            getPos,
            host,
            () => isEditable,
            subscribeEditable,
          ),
      },
      dispatchTransaction(tr: Transaction) {
        if (!view || destroyed) return;
        const nextState = view.state.apply(tr);
        view.updateState(nextState);

        if (tr.docChanged && prevSerialize) {
          const applyEditsData = tr.getMeta(APPLY_EDITS_META) as
            | { parsed: ParsedDoc; text: string; changes: TextChange[] }
            | undefined;

          if (applyEditsData) {
            prevSerialize = applyEditsData.parsed;
            currentText = applyEditsData.text;
            version++;
            host.onChange?.({
              text: currentText,
              changes: applyEditsData.changes,
              version,
            });
          } else {
            const serialized = serializeFwmd(nextState.doc, prevSerialize);
            prevSerialize = serialized;
            currentText = serialized.markdown;
            version++;
            host.onChange?.({
              text: serialized.markdown,
              changes: serialized.blockChanges,
              version,
            });
          }
        }
      },
    });
  };

  const initialParsed = parseFwmd(initialText);
  if (!initialParsed.ok) {
    reportError(initialParsed);
  } else {
    mountView(initialParsed);
  }

  const editor: FwmdEditor = {
    getText(): string {
      return currentText;
    },

    setText(text: string): void {
      if (destroyed || text === currentText) return;
      currentText = text;
      const parsed = parseFwmd(text);
      if (!parsed.ok) {
        destroyView();
        prevSerialize = null;
        reportError(parsed);
        return;
      }

      if (!view) {
        mountView(parsed);
        version++;
        return;
      }

      prevSerialize = parsed;
      version++;
      view.updateState(createEditorState(parsed.doc));
    },

    setEditable(editable: boolean): void {
      if (destroyed || isEditable === editable) return;
      isEditable = editable;
      if (view) {
        view.setProps({ editable: () => isEditable });
      }
      for (const cb of editableListeners) {
        cb();
      }
    },

    setWritingSystems(ws: Record<string, WritingSystemOverride>): void {
      if (destroyed) return;
      hostWs = { ...ws };
      if (view) {
        view.dispatch(view.state.tr.setMeta(setWritingSystemsMeta, hostWs));
      }
    },

    setDiagnostics(diagnostics: EditorDiagnostic[], diagVersion?: number): void {
      if (destroyed || !view || !prevSerialize) return;
      if (diagVersion !== undefined && diagVersion < version) return;
      view.dispatch(
        view.state.tr.setMeta(setDiagnosticsMeta, {
          diagnostics,
          version: diagVersion ?? version,
          sourceMap: prevSerialize.sourceMap,
        }),
      );
    },

    revealRange(mdFrom: number, mdTo?: number): void {
      if (destroyed || !view || !prevSerialize) return;
      const range = prevSerialize.sourceMap.mdRangeToPm(mdFrom, mdTo ?? mdFrom);
      const max = view.state.doc.content.size;
      const from = Math.max(0, Math.min(max, range.from));
      const to = Math.max(from, Math.min(max, range.to));

      const $from = view.state.doc.resolve(from);
      let sel: Selection;
      if (from < to && $from.parent.isTextblock && view.state.doc.resolve(to).parent.isTextblock) {
        sel = TextSelection.create(view.state.doc, from, to);
      } else {
        const nodeAfter = $from.nodeAfter;
        if (nodeAfter && nodeAfter.isAtom && !nodeAfter.isInline) {
          sel = NodeSelection.create(view.state.doc, from);
        } else {
          sel = Selection.near($from);
        }
      }
      view.dispatch(view.state.tr.setSelection(sel).scrollIntoView());
      view.focus();
    },

    applyEdits(edits: TextChange[]): void {
      if (destroyed || !isEditable || edits.length === 0) return;
      const nextText = applyTextChanges(currentText, edits);
      if (nextText === currentText) return;
      const parsed = parseFwmd(nextText);
      if (!parsed.ok) {
        host.onError?.({
          reason: parsed.reason,
          message: parsed.message,
          line: parsed.line,
        });
        return;
      }

      if (!view) {
        currentText = nextText;
        mountView(parsed);
        version++;
        host.onChange?.({ text: nextText, changes: edits, version });
        return;
      }

      const tr = view.state.tr
        .replaceWith(0, view.state.doc.content.size, parsed.doc.content)
        .setMeta(APPLY_EDITS_META, { parsed, text: nextText, changes: edits });
      view.dispatch(tr);
    },

    getActiveWritingSystem(): ActiveSpanInfo | null {
      if (!view) return null;
      return getActiveWritingSystemFromState(view.state);
    },

    toggleWritingSystem(opts: ToggleWritingSystemOptions): boolean {
      if (!view || !isEditable) return false;
      const ok = toggleWritingSystem(opts)(view.state, view.dispatch, view);
      if (ok) view.focus();
      return ok;
    },

    exitWritingSystem(): boolean {
      if (!view || !isEditable) return false;
      const ok = exitWritingSystem()(view.state, view.dispatch, view);
      if (ok) view.focus();
      return ok;
    },

    insertGlossExample(): boolean {
      if (!view || !isEditable) return false;
      const ok = insertGlossExample()(view.state, view.dispatch, view);
      if (ok) view.focus();
      return ok;
    },

    focus(): void {
      view?.focus();
    },

    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      editableListeners.clear();
      destroyView();
      clearErrorBanner();
    },
  };

  host.onReady?.(editor);
  return editor;
}
