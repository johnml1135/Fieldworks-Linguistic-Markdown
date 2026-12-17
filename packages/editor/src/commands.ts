import type { Mark } from 'prosemirror-model';
import { type Command, NodeSelection } from 'prosemirror-state';
import type { ToggleWritingSystemOptions } from './host.js';
import { getWsResolverFromState } from './plugins/ws-decorations.js';
import { fwmdSchema } from './schema.js';

function wsAttrsMatch(mark: Mark, opts: ToggleWritingSystemOptions): boolean {
  const lang = opts.lang ?? null;
  const via = opts.via ?? null;
  const dir = opts.dir ?? null;
  return (
    (mark.attrs.lang ?? null) === lang &&
    (mark.attrs.via ?? null) === via &&
    (mark.attrs.dir ?? null) === dir
  );
}

/**
 * Toggles a `ws` mark on the current selection or stored marks.
 * If an identical `ws` mark is already active, removes it; if a different `ws` mark
 * is active, replaces it.
 */
export function toggleWritingSystem(opts: ToggleWritingSystemOptions): Command {
  return (state, dispatch) => {
    const wsType = fwmdSchema.marks.ws;
    if (!wsType) return false;

    const { from, to, empty, $from } = state.selection;
    if (!empty && !$from.parent.inlineContent) return false;

    const newMark = wsType.create({
      lang: opts.lang ?? null,
      via: opts.via ?? null,
      dir: opts.dir ?? null,
      id: null,
      classes: [],
      extraAttrs: [],
    });

    if (empty) {
      const currentMarks = state.storedMarks ?? $from.marks();
      const existing = currentMarks.find((m) => m.type === wsType);
      if (dispatch) {
        let tr = state.tr;
        if (existing && wsAttrsMatch(existing, opts)) {
          tr = tr.removeStoredMark(wsType);
        } else {
          if (existing) tr = tr.removeStoredMark(wsType);
          tr = tr.addStoredMark(newMark);
        }
        dispatch(tr);
      }
      return true;
    }

    let allHaveExact = true;
    let sawTextOrInline = false;
    state.doc.nodesBetween(from, to, (node) => {
      if (node.isInline) {
        sawTextOrInline = true;
        const m = node.marks.find((x) => x.type === wsType);
        if (!m || !wsAttrsMatch(m, opts)) {
          allHaveExact = false;
        }
      }
    });

    if (dispatch) {
      let tr = state.tr.removeMark(from, to, wsType);
      if (!(sawTextOrInline && allHaveExact)) {
        tr = tr.addMark(from, to, newMark);
      }
      dispatch(tr);
    }
    return true;
  };
}

/**
 * Exits the active writing-system mark by clearing `ws` from `storedMarks`
 * so subsequent typing continues outside the span.
 */
export function exitWritingSystem(): Command {
  return (state, dispatch) => {
    const wsType = fwmdSchema.marks.ws;
    if (!wsType) return false;

    const activeMarks = state.storedMarks ?? state.selection.$from.marks();
    const hasWs = activeMarks.some((m) => m.type === wsType);
    if (!hasWs) return false;

    if (dispatch) {
      dispatch(state.tr.removeStoredMark(wsType));
    }
    return true;
  };
}

/**
 * Inserts a new valid `gloss_block` template at the current block position
 * using the document's `vernacular` and `analysis` defaults when present.
 */
export function insertGlossExample(): Command {
  return (state, dispatch) => {
    const glossType = fwmdSchema.nodes.gloss_block;
    if (!glossType) return false;

    const resolver = getWsResolverFromState(state);
    const vSuffix = resolver.defaults.vernacular ? `-${resolver.defaults.vernacular}` : '';
    const aSuffix = resolver.defaults.analysis ? `-${resolver.defaults.analysis}` : '';
    const col = Math.max(`\\tx${vSuffix}`.length, `\\ge${aSuffix}`.length) + 2;

    const raw = [
      `${`\\tx${vSuffix}`.padEnd(col)}word`,
      `${`\\mb${vSuffix}`.padEnd(col)}word`,
      `${`\\ge${aSuffix}`.padEnd(col)}gloss`,
      `${`\\ft${aSuffix}`.padEnd(col)}''`,
    ].join('\n');

    const node = glossType.create({
      id: null,
      classes: ['gloss'],
      extraAttrs: [],
      info: '',
      fence: '```',
      raw,
    });

    const { $from } = state.selection;
    let insertPos: number;
    let replaceEmptyPara = false;
    let paraStart = 0;
    let paraEnd = 0;

    if ($from.depth >= 1) {
      const parent = $from.node($from.depth);
      if (parent.type.name === 'paragraph' && parent.content.size === 0) {
        replaceEmptyPara = true;
        paraStart = $from.before($from.depth);
        paraEnd = $from.after($from.depth);
        insertPos = paraStart;
      } else {
        insertPos = $from.after(1);
      }
    } else {
      insertPos = state.doc.content.size;
    }

    if (dispatch) {
      let tr = replaceEmptyPara
        ? state.tr.replaceWith(paraStart, paraEnd, node)
        : state.tr.insert(insertPos, node);
      if (tr.doc.nodeAt(insertPos)?.type === glossType) {
        tr = tr.setSelection(NodeSelection.create(tr.doc, insertPos));
      }
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}
