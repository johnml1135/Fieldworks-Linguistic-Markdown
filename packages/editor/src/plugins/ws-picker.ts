import type { EditorView } from 'prosemirror-view';
import {
  exitWritingSystem,
  getAvailableWritingSystems,
  toggleWritingSystem,
} from '../commands.js';
import type { WritingSystemOverride } from '../host.js';
import {
  getActiveWritingSystemFromState,
  getMetaFromState,
  wsDecorationsPluginKey,
} from './ws-decorations.js';

export function positionDropdown(
  el: HTMLElement,
  anchorEl: HTMLElement,
  doc: Document,
  estWidth = 240,
  estHeight = 260,
): void {
  const rect = anchorEl.getBoundingClientRect();
  const win = doc.defaultView;
  const vw = win?.innerWidth ?? 1024;
  const vh = win?.innerHeight ?? 768;
  const left = Math.max(8, Math.min(rect.left, vw - estWidth - 8));
  const top =
    rect.bottom + estHeight > vh - 8
      ? Math.max(8, rect.top - estHeight - 4)
      : Math.max(8, rect.bottom + 4);
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

export function buildWsPickerDropdownContent(options: {
  doc: Document;
  view: EditorView;
  hostWs?: Record<string, WritingSystemOverride>;
  container: HTMLElement;
  onClose: () => void;
}): void {
  const { doc, view, hostWs, container, onClose } = options;
  container.textContent = '';

  const meta = getMetaFromState(view.state);
  const overrides = hostWs ?? wsDecorationsPluginKey.getState(view.state)?.hostWs;
  const available = getAvailableWritingSystems(meta, overrides);
  const active = getActiveWritingSystemFromState(view.state);

  for (const ws of available) {
    const isCurrent =
      (active?.lang && active.lang.toLowerCase() === ws.tag.toLowerCase()) ||
      (ws.via !== undefined && active?.via === ws.via);

    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = isCurrent ? 'fwmd-dropdown-item is-active' : 'fwmd-dropdown-item';

    const label = doc.createElement('span');
    label.textContent = ws.name ? `${ws.name}` : ws.tag;

    const tagBadge = doc.createElement('span');
    tagBadge.className = 'fwmd-dropdown-meta';
    tagBadge.textContent = ws.via ? `${ws.tag} (.${ws.via})` : ws.tag;

    btn.appendChild(label);
    btn.appendChild(tagBadge);

    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      toggleWritingSystem(ws.via ? { via: ws.via } : { lang: ws.tag })(
        view.state,
        view.dispatch,
        view,
      );
      view.focus();
    });
    container.appendChild(btn);
  }

  const customRow = doc.createElement('div');
  customRow.className = 'fwmd-ws-custom-row';

  const input = doc.createElement('input');
  input.type = 'text';
  input.className = 'fwmd-ws-tag-input';
  input.placeholder = 'BCP 47 tag (e.g. sw)';
  input.setAttribute('aria-label', 'BCP 47 language tag');

  const applyBtn = doc.createElement('button');
  applyBtn.type = 'button';
  applyBtn.className = 'fwmd-ws-tag-apply';
  applyBtn.textContent = 'Apply';

  const applyTag = () => {
    const tag = input.value.trim();
    if (!tag) return;
    onClose();
    toggleWritingSystem({ lang: tag })(view.state, view.dispatch, view);
    view.focus();
  };

  applyBtn.addEventListener('mousedown', (e) => e.preventDefault());
  applyBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    applyTag();
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      applyTag();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      view.focus();
    }
  });

  customRow.appendChild(input);
  customRow.appendChild(applyBtn);
  container.appendChild(customRow);

  const plainBtn = doc.createElement('button');
  plainBtn.type = 'button';
  plainBtn.className = 'fwmd-dropdown-item fwmd-ws-plain-btn';
  plainBtn.textContent = 'Plain (exit span)';
  const shortcut = doc.createElement('span');
  shortcut.className = 'fwmd-dropdown-meta';
  shortcut.textContent = 'Esc';
  plainBtn.appendChild(shortcut);

  plainBtn.addEventListener('mousedown', (e) => e.preventDefault());
  plainBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClose();
    exitWritingSystem()(view.state, view.dispatch, view);
    view.focus();
  });
  container.appendChild(plainBtn);
}
