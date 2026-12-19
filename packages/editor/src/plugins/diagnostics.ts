import type { Node as PmNode } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import type { EditorCodeAction, EditorDiagnostic, EditorHover } from '../host.js';
import { renderHoverContent } from '../hover-sanitize.js';
import type { TextChange } from '../serialize.js';
import type { SourceMap } from '../source-map.js';

export interface DiagnosticsState {
  version: number;
  decorations: DecorationSet;
}

export interface SetDiagnosticsPayload {
  diagnostics: readonly EditorDiagnostic[];
  version: number;
  sourceMap: SourceMap;
}

export const diagnosticsPluginKey = new PluginKey<DiagnosticsState>('fwmd-diagnostics');
export const setDiagnosticsMeta = 'fwmd-set-diagnostics';
const quickFixHandlers = new WeakMap<EditorView, () => void>();

function diagClass(severity: EditorDiagnostic['severity']): string {
  if (severity === 'error') return 'fwmd-diag-error';
  if (severity === 'warning') return 'fwmd-diag-warning';
  return 'fwmd-diag-info';
}

function makeDiagnosticDecoration(
  doc: PmNode,
  rawFrom: number,
  rawTo: number,
  diag: EditorDiagnostic,
): Decoration | null {
  const max = doc.content.size;
  if (max === 0) return null;

  let from = Math.max(0, Math.min(max, Math.min(rawFrom, rawTo)));
  let to = Math.max(0, Math.min(max, Math.max(rawFrom, rawTo)));
  const cls = diagClass(diag.severity);
  const spec = { diagnostic: diag };

  // Check if from lies on or inside an atom/leaf block node (e.g., front_matter, gloss_block)
  const nodeAtFrom = doc.nodeAt(from);
  if (nodeAtFrom && nodeAtFrom.isAtom && !nodeAtFrom.isInline) {
    return Decoration.node(from, from + nodeAtFrom.nodeSize, { class: cls }, spec);
  }
  const $from = doc.resolve(from);
  if ($from.depth >= 1) {
    const ancestor = $from.node($from.depth);
    if (ancestor.isAtom && !ancestor.isInline) {
      const bFrom = $from.before($from.depth);
      return Decoration.node(bFrom, bFrom + ancestor.nodeSize, { class: cls }, spec);
    }
  }

  if (from === to) {
    const $pos = doc.resolve(from);
    if ($pos.parent.isTextblock) {
      if ($pos.parentOffset < $pos.parent.content.size) {
        to = Math.min(max, from + 1);
      } else if ($pos.parentOffset > 0) {
        from = Math.max(0, from - 1);
      } else {
        const bFrom = $pos.before($pos.depth);
        return Decoration.node(bFrom, bFrom + $pos.parent.nodeSize, { class: cls }, spec);
      }
    } else {
      const after = $pos.nodeAfter;
      if (after && !after.isInline) {
        return Decoration.node(from, from + after.nodeSize, { class: cls }, spec);
      }
      return null;
    }
  }

  if (from < to) {
    const $f = doc.resolve(from);
    const $t = doc.resolve(to);
    if ($f.parent.isTextblock && $t.parent.isTextblock) {
      return Decoration.inline(from, to, { class: cls }, spec);
    }
    if ($f.parent.isTextblock) {
      const endOfBlock = $f.end($f.depth);
      if (from < endOfBlock) {
        return Decoration.inline(from, Math.min(to, endOfBlock), { class: cls }, spec);
      }
    }
    const block = $f.nodeAfter;
    if (block && !block.isInline) {
      return Decoration.node(from, from + block.nodeSize, { class: cls }, spec);
    }
  }
  return null;
}

function buildDiagnosticsDecorations(
  doc: PmNode,
  payload: SetDiagnosticsPayload,
): DecorationSet {
  const decos: Decoration[] = [];
  for (const diag of payload.diagnostics) {
    const range = payload.sourceMap.mdRangeToPm(diag.from, diag.to);
    const deco = makeDiagnosticDecoration(doc, range.from, range.to, diag);
    if (deco) decos.push(deco);
  }
  return DecorationSet.create(doc, decos);
}

export function getDiagnosticsAtPos(
  state: EditorState,
  from: number,
  to = from,
): { from: number; to: number; diagnostic: EditorDiagnostic }[] {
  const pluginState = diagnosticsPluginKey.getState(state);
  if (!pluginState) return [];
  const found = pluginState.decorations.find(from, to);
  const out: { from: number; to: number; diagnostic: EditorDiagnostic }[] = [];
  for (const d of found) {
    const diag = (d.spec as { diagnostic?: EditorDiagnostic } | undefined)?.diagnostic;
    if (diag) {
      out.push({ from: d.from, to: d.to, diagnostic: diag });
    }
  }
  return out;
}

export function triggerQuickFixOnView(view: EditorView): boolean {
  const fn = quickFixHandlers.get(view);
  if (!fn) return false;
  fn();
  return true;
}

export interface DiagnosticsPluginOptions {
  getSourceMap?: () => SourceMap | null;
  isEditable?: () => boolean;
  getHover?: (mdOffset: number) => Promise<EditorHover | null> | EditorHover | null;
  onHoverCommand?: (commandUri: string) => void;
  getCodeActions?: (
    mdFrom: number,
    mdTo: number,
  ) => Promise<EditorCodeAction[]> | EditorCodeAction[];
  applyEdits?: (edits: TextChange[]) => void;
}

function positionTooltip(el: HTMLElement, x: number, y: number, doc: Document): void {
  const win = doc.defaultView;
  const vw = win?.innerWidth ?? 1024;
  const vh = win?.innerHeight ?? 768;
  el.style.left = '0px';
  el.style.top = '0px';
  el.hidden = false;
  const w = Math.max(120, el.offsetWidth || 280);
  const h = Math.max(24, el.offsetHeight || 80);
  const left = Math.max(8, Math.min(x, vw - w - 8));
  let top = y + 8;
  if (top + h > vh - 8) {
    top = Math.max(8, y - h - 8);
  }
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

function positionFloating(el: HTMLElement, x: number, y: number, doc: Document): void {
  const win = doc.defaultView;
  const vw = win?.innerWidth ?? 1024;
  const vh = win?.innerHeight ?? 768;
  el.style.left = `${Math.max(8, Math.min(x, vw - 280))}px`;
  el.style.top = `${Math.max(8, Math.min(y + 16, vh - 160))}px`;
}

export function diagnosticsPlugin(options: DiagnosticsPluginOptions = {}): Plugin<DiagnosticsState> {
  return new Plugin<DiagnosticsState>({
    key: diagnosticsPluginKey,
    state: {
      init(_config, instance) {
        return {
          version: -1,
          decorations: DecorationSet.empty,
        };
        void instance;
      },
      apply(tr, prev) {
        const payload = tr.getMeta(setDiagnosticsMeta) as SetDiagnosticsPayload | undefined;
        if (payload) {
          if (payload.version < prev.version) {
            return {
              version: prev.version,
              decorations: tr.docChanged ? prev.decorations.map(tr.mapping, tr.doc) : prev.decorations,
            };
          }
          return {
            version: payload.version,
            decorations: buildDiagnosticsDecorations(tr.doc, payload),
          };
        }
        if (tr.docChanged && prev.decorations !== DecorationSet.empty) {
          return {
            version: prev.version,
            decorations: prev.decorations.map(tr.mapping, tr.doc),
          };
        }
        return prev;
      },
    },
    props: {
      decorations(state) {
        return diagnosticsPluginKey.getState(state)?.decorations ?? null;
      },
      handleKeyDown(view, event) {
        if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key === '.') {
          if (options.isEditable && !options.isEditable()) return false;
          return triggerQuickFixOnView(view);
        }
        return false;
      },
    },
    view(editorView) {
      const doc = editorView.dom.ownerDocument;
      if (!doc || typeof doc.createElement !== 'function') {
        return {};
      }

      let hoverTimer: ReturnType<typeof setTimeout> | null = null;
      let leaveTimer: ReturnType<typeof setTimeout> | null = null;
      let tooltipHovered = false;
      let hoverSeq = 0;
      let actionSeq = 0;
      let tooltipEl: HTMLDivElement | null = null;
      let popoverEl: HTMLDivElement | null = null;

      const clearLeaveTimer = () => {
        if (leaveTimer !== null) {
          clearTimeout(leaveTimer);
          leaveTimer = null;
        }
      };

      const hideTooltip = () => {
        if (hoverTimer !== null) {
          clearTimeout(hoverTimer);
          hoverTimer = null;
        }
        clearLeaveTimer();
        tooltipHovered = false;
        hoverSeq++;
        if (tooltipEl) tooltipEl.hidden = true;
      };

      const scheduleHideTooltip = () => {
        clearLeaveTimer();
        leaveTimer = setTimeout(() => {
          leaveTimer = null;
          if (!tooltipHovered) {
            hideTooltip();
          }
        }, 180);
      };

      const ensureTooltip = (): HTMLDivElement => {
        if (!tooltipEl) {
          tooltipEl = doc.createElement('div');
          tooltipEl.className = 'fwmd-tooltip';
          tooltipEl.setAttribute('role', 'tooltip');
          tooltipEl.hidden = true;
          tooltipEl.addEventListener('mouseenter', () => {
            tooltipHovered = true;
            clearLeaveTimer();
          });
          tooltipEl.addEventListener('mouseleave', (e) => {
            tooltipHovered = false;
            const next = e.relatedTarget as Node | null;
            if (next && editorView.dom.contains(next)) return;
            scheduleHideTooltip();
          });
          doc.body.appendChild(tooltipEl);
        }
        return tooltipEl;
      };

      const ensurePopover = (): HTMLDivElement => {
        if (!popoverEl) {
          popoverEl = doc.createElement('div');
          popoverEl.className = 'fwmd-quickfix-popover';
          popoverEl.setAttribute('role', 'menu');
          popoverEl.hidden = true;
          doc.body.appendChild(popoverEl);
        }
        return popoverEl;
      };

      const hidePopover = () => {
        actionSeq++;
        if (popoverEl) popoverEl.hidden = true;
      };

      const openQuickFix = async (pmFrom: number, pmTo: number, coords?: { x: number; y: number }) => {
        if (options.isEditable && !options.isEditable()) return;
        if (!options.getCodeActions || !options.getSourceMap) return;
        const sm = options.getSourceMap();
        if (!sm) return;

        const seq = ++actionSeq;
        const mdRange = sm.pmRangeToMd(pmFrom, pmTo);
        let actions: EditorCodeAction[];
        try {
          actions = await options.getCodeActions(mdRange.from, mdRange.to);
        } catch {
          return;
        }
        if (seq !== actionSeq) return;

        const pop = ensurePopover();
        pop.textContent = '';
        if (!actions || actions.length === 0) {
          const empty = doc.createElement('div');
          empty.className = 'fwmd-quickfix-empty';
          empty.textContent = 'No code actions available';
          pop.appendChild(empty);
        } else {
          for (const action of actions) {
            const btn = doc.createElement('button');
            btn.type = 'button';
            btn.className = 'fwmd-quickfix-item';
            btn.textContent = action.title;
            btn.addEventListener('click', (e) => {
              e.preventDefault();
              e.stopPropagation();
              hidePopover();
              hideTooltip();
              options.applyEdits?.(action.edits);
              editorView.focus();
            });
            pop.appendChild(btn);
          }
        }

        const anchor = coords ?? (() => {
          const c = editorView.coordsAtPos(pmFrom);
          return { x: c.left, y: c.bottom };
        })();
        positionFloating(pop, anchor.x, anchor.y, doc);
        pop.hidden = false;
      };

      const onMouseMove = (e: MouseEvent) => {
        if (tooltipHovered) return;
        clearLeaveTimer();
        if (hoverTimer !== null) clearTimeout(hoverTimer);
        const clientX = e.clientX;
        const clientY = e.clientY;
        hoverTimer = setTimeout(async () => {
          hoverTimer = null;
          if (tooltipHovered) return;
          const seq = ++hoverSeq;
          const hit = editorView.posAtCoords({ left: clientX, top: clientY });
          if (!hit) {
            if (tooltipEl) tooltipEl.hidden = true;
            return;
          }

          const diags = getDiagnosticsAtPos(editorView.state, hit.pos, hit.pos);
          let hoverInfo: EditorHover | null = null;
          if (options.getHover && options.getSourceMap) {
            const sm = options.getSourceMap();
            if (sm) {
              try {
                hoverInfo = await options.getHover(sm.pmToMd(hit.pos));
              } catch {
                hoverInfo = null;
              }
            }
          }
          if (seq !== hoverSeq || tooltipHovered) return;

          if (diags.length === 0 && !hoverInfo?.contents) {
            if (tooltipEl) tooltipEl.hidden = true;
            return;
          }

          const tip = ensureTooltip();
          tip.textContent = '';

          for (const entry of diags) {
            const row = doc.createElement('div');
            row.className = `fwmd-tooltip-diag fwmd-tooltip-${entry.diagnostic.severity}`;
            const msg = doc.createElement('span');
            msg.textContent = entry.diagnostic.message;
            row.appendChild(msg);
            if (entry.diagnostic.code) {
              const code = doc.createElement('span');
              code.className = 'fwmd-tooltip-code';
              code.textContent = ` (${entry.diagnostic.code})`;
              row.appendChild(code);
            }
            tip.appendChild(row);
          }

          if (hoverInfo?.contents) {
            const hoverEl = doc.createElement('div');
            hoverEl.className = 'fwmd-tooltip-hover';
            hoverEl.appendChild(
              renderHoverContent(doc, hoverInfo, (commandUri) => {
                hideTooltip();
                options.onHoverCommand?.(commandUri);
              }),
            );
            tip.appendChild(hoverEl);
          }

          if (diags.length > 0 && options.getCodeActions && (!options.isEditable || options.isEditable())) {
            const fixBtn = doc.createElement('button');
            fixBtn.type = 'button';
            fixBtn.className = 'fwmd-tooltip-action';
            fixBtn.textContent = 'Quick Fix…';
            fixBtn.addEventListener('click', (ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              void openQuickFix(diags[0].from, diags[0].to, { x: clientX, y: clientY });
            });
            tip.appendChild(fixBtn);
          }

          positionTooltip(tip, clientX, clientY, doc);
        }, 250);
      };

      const onMouseLeave = (e: MouseEvent) => {
        if (hoverTimer !== null) {
          clearTimeout(hoverTimer);
          hoverTimer = null;
        }
        const next = e.relatedTarget as Node | null;
        if (next && tooltipEl && tooltipEl.contains(next)) return;
        scheduleHideTooltip();
      };

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          hideTooltip();
          hidePopover();
        }
      };

      const onDocMouseDown = (e: MouseEvent) => {
        const target = e.target as Node | null;
        if (popoverEl && !popoverEl.hidden && target && !popoverEl.contains(target)) {
          hidePopover();
        }
        if (tooltipEl && !tooltipEl.hidden && target && !tooltipEl.contains(target)) {
          hideTooltip();
        }
      };

      const onBlur = () => {
        hideTooltip();
        hidePopover();
      };

      const onScroll = () => {
        hideTooltip();
        hidePopover();
      };

      const win = doc.defaultView;
      editorView.dom.addEventListener('mousemove', onMouseMove);
      editorView.dom.addEventListener('mouseleave', onMouseLeave);
      editorView.dom.addEventListener('blur', onBlur);
      doc.addEventListener('keydown', onKeyDown);
      doc.addEventListener('mousedown', onDocMouseDown);
      win?.addEventListener('scroll', onScroll, true);

      quickFixHandlers.set(editorView, () => {
        const { from, to } = editorView.state.selection;
        const diags = getDiagnosticsAtPos(editorView.state, from, to);
        const targetFrom = diags.length > 0 ? diags[0].from : from;
        const targetTo = diags.length > 0 ? diags[0].to : to;
        void openQuickFix(targetFrom, targetTo);
      });

      return {
        destroy() {
          quickFixHandlers.delete(editorView);
          hideTooltip();
          hidePopover();
          editorView.dom.removeEventListener('mousemove', onMouseMove);
          editorView.dom.removeEventListener('mouseleave', onMouseLeave);
          editorView.dom.removeEventListener('blur', onBlur);
          doc.removeEventListener('keydown', onKeyDown);
          doc.removeEventListener('mousedown', onDocMouseDown);
          win?.removeEventListener('scroll', onScroll, true);
          tooltipEl?.remove();
          popoverEl?.remove();
          tooltipEl = null;
          popoverEl = null;
        },
      };
    },
  });
}
