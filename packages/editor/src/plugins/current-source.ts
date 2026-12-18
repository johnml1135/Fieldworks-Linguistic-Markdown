import type { Node as PmNode } from 'prosemirror-model';
import {
  type EditorState,
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
} from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import type { EditorMode } from '../host.js';
import { parseFwmd } from '../parse.js';
import { serializeBlock, type SerializePrev } from '../serialize.js';

export interface ActiveTopLevelBlock {
  index: number;
  pos: number;
  node: PmNode;
}

export interface CurrentSourceState {
  mode: EditorMode;
  activeBlock: ActiveTopLevelBlock | null;
}

export const currentSourcePluginKey = new PluginKey<CurrentSourceState>('fwmd-current-source');
export const setCurrentSourceModeMeta = 'fwmd-set-current-source-mode';

interface ActiveWidgetController {
  commit: () => boolean;
  setEditable: (editable: boolean) => void;
  destroy: () => void;
}

const activeWidgets = new WeakMap<EditorView, ActiveWidgetController>();

/**
 * Returns the top-level body block (ignoring `front_matter`) containing the selection.
 */
export function getActiveTopLevelBlock(state: EditorState): ActiveTopLevelBlock | null {
  const { doc, selection } = state;
  const { $from } = selection;

  if ($from.depth >= 1) {
    const targetPos = $from.before(1);
    let pos = 0;
    for (let i = 0; i < doc.childCount; i++) {
      const child = doc.child(i);
      if (pos === targetPos) {
        if (child.type.name === 'front_matter') return null;
        return { index: i, pos, node: child };
      }
      pos += child.nodeSize;
    }
    return null;
  }

  let pos = 0;
  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i);
    const end = pos + child.nodeSize;
    if (child.type.name !== 'front_matter') {
      if (
        (selection instanceof NodeSelection && selection.from === pos) ||
        (selection.from >= pos && selection.from < end) ||
        (i === doc.childCount - 1 && selection.from === end)
      ) {
        return { index: i, pos, node: child };
      }
    }
    pos = end;
  }
  return null;
}

export function commitCurrentSourceOnView(view: EditorView): boolean {
  const ctrl = activeWidgets.get(view);
  if (!ctrl) return true;
  return ctrl.commit();
}

function getBlockMarkdown(node: PmNode, serialized: SerializePrev | null): string {
  const origin = serialized?.origins.get(node);
  if (origin && !origin.syntheticEmpty) return origin.raw;
  if (origin?.syntheticEmpty) return '';
  return serializeBlock(node);
}

function extractBodyBlocks(doc: PmNode): PmNode[] {
  const blocks: PmNode[] = [];
  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i);
    if (child.type.name !== 'front_matter') {
      blocks.push(child);
    }
  }
  return blocks;
}

export interface CurrentSourcePluginOptions {
  initialMode?: EditorMode;
  isEditable: () => boolean;
  subscribeEditable?: (cb: () => void) => () => void;
  getSerialized: () => SerializePrev | null;
}

export function currentSourcePlugin(
  options: CurrentSourcePluginOptions,
): Plugin<CurrentSourceState> {
  return new Plugin<CurrentSourceState>({
    key: currentSourcePluginKey,
    state: {
      init(_config, instance) {
        const mode = options.initialMode ?? 'rich';
        return {
          mode,
          activeBlock: mode === 'current' ? getActiveTopLevelBlock(instance) : null,
        };
      },
      apply(tr, prev, _oldState, newState) {
        const nextMode = tr.getMeta(setCurrentSourceModeMeta) as EditorMode | undefined;
        const mode = nextMode ?? prev.mode;
        if (mode !== 'current') {
          if (prev.mode !== mode || prev.activeBlock !== null) {
            return { mode, activeBlock: null };
          }
          return prev;
        }
        if (nextMode !== undefined || tr.docChanged || tr.selectionSet) {
          return { mode, activeBlock: getActiveTopLevelBlock(newState) };
        }
        return prev;
      },
    },
    props: {
      decorations(state) {
        const ps = currentSourcePluginKey.getState(state);
        if (!ps || ps.mode !== 'current' || !ps.activeBlock) return null;

        const { index, pos, node } = ps.activeBlock;
        const initialRaw = getBlockMarkdown(node, options.getSerialized());

        const hiddenDeco = Decoration.node(pos, pos + node.nodeSize, {
          class: 'fwmd-current-source-hidden',
        });

        const widgetDeco = Decoration.widget(
          pos,
          (view, getPos) => {
            const doc = view.dom.ownerDocument;
            const card = doc.createElement('div');
            card.className = 'fwmd-current-source-card';

            const header = doc.createElement('div');
            header.className = 'fwmd-current-source-header';
            const label = doc.createElement('span');
            label.textContent = 'Markdown';
            const hint = doc.createElement('span');
            hint.className = 'fwmd-current-source-hint';
            hint.textContent = 'Esc or click outside to apply';
            header.appendChild(label);
            header.appendChild(hint);

            const textarea = doc.createElement('textarea');
            textarea.className = 'fwmd-current-source-input';
            textarea.spellcheck = false;
            textarea.readOnly = !options.isEditable();
            textarea.value = initialRaw;
            textarea.rows = Math.max(2, initialRaw.split('\n').length);

            const errorEl = doc.createElement('div');
            errorEl.className = 'fwmd-current-source-error';
            errorEl.hidden = true;

            const autoSize = () => {
              textarea.rows = Math.max(2, textarea.value.split('\n').length);
              if (textarea.style) {
                textarea.style.height = 'auto';
                if (textarea.scrollHeight > 0) {
                  textarea.style.height = `${textarea.scrollHeight}px`;
                }
              }
            };

            let committed = false;

            const commit = (): boolean => {
              if (committed) return true;
              const nextRaw = textarea.value;
              if (nextRaw === initialRaw) {
                committed = true;
                errorEl.hidden = true;
                return true;
              }
              if (!options.isEditable()) return true;

              const parsed = parseFwmd(nextRaw);
              if (!parsed.ok) {
                errorEl.textContent = parsed.message;
                errorEl.hidden = false;
                textarea.focus();
                return false;
              }

              const blocks = extractBodyBlocks(parsed.doc);
              if (blocks.length === 0) {
                errorEl.textContent = 'Block must contain valid Markdown content.';
                errorEl.hidden = false;
                textarea.focus();
                return false;
              }

              errorEl.hidden = true;
              committed = true;

              const currentPos = getPos();
              if (currentPos === undefined) return true;
              const currentNode = view.state.doc.nodeAt(currentPos);
              if (!currentNode) return true;

              let tr = view.state.tr.replaceWith(
                currentPos,
                currentPos + currentNode.nodeSize,
                blocks,
              );
              const targetPos = Math.min(currentPos + 1, tr.doc.content.size);
              tr = tr.setSelection(Selection.near(tr.doc.resolve(targetPos)));
              view.dispatch(tr);
              return true;
            };

            textarea.addEventListener('input', () => {
              committed = false;
              errorEl.hidden = true;
              autoSize();
            });

            textarea.addEventListener('blur', () => {
              commit();
            });

            textarea.addEventListener('keydown', (e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                if (commit()) {
                  view.focus();
                }
              } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                if (commit()) {
                  view.focus();
                }
              }
            });

            card.appendChild(header);
            card.appendChild(textarea);
            card.appendChild(errorEl);

            const ctrl: ActiveWidgetController = {
              commit,
              setEditable(editable) {
                textarea.readOnly = !editable;
              },
              destroy() {
                if (activeWidgets.get(view) === ctrl) {
                  activeWidgets.delete(view);
                }
              },
            };
            activeWidgets.set(view, ctrl);

            setTimeout(() => autoSize(), 0);
            return card;
          },
          {
            side: -1,
            key: `fwmd-cs-${index}-${initialRaw.length}`,
            stopEvent(event) {
              if (
                event.type === 'keydown' &&
                event instanceof KeyboardEvent &&
                event.altKey &&
                (event.key === '/' || event.code === 'Slash')
              ) {
                return false;
              }
              return true;
            },
            ignoreMutation: () => true,
            destroy(dom) {
              void dom;
            },
          },
        );

        return DecorationSet.create(state.doc, [hiddenDeco, widgetDeco]);
      },
    },
    view(editorView) {
      const unsub = options.subscribeEditable?.(() => {
        activeWidgets.get(editorView)?.setEditable(options.isEditable());
      });
      return {
        destroy() {
          unsub?.();
          activeWidgets.get(editorView)?.destroy();
        },
      };
    },
  });
}
