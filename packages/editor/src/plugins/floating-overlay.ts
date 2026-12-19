export interface OverlayRect {
  left: number;
  top: number;
  right?: number;
  bottom?: number;
  width?: number;
  height?: number;
}

export interface OverlaySize {
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface ComputeOverlayPositionOptions {
  placement?: 'below' | 'above';
  align?: 'start' | 'center';
  gap?: number;
  padding?: number;
  autoFlip?: boolean;
}

export interface OverlayCoordinates {
  left: number;
  top: number;
  placement: 'below' | 'above';
}

export function computeOverlayPosition(
  anchorRect: OverlayRect,
  overlaySize: OverlaySize,
  viewport: ViewportSize,
  options?: ComputeOverlayPositionOptions,
): OverlayCoordinates {
  const placement = options?.placement ?? 'below';
  const align = options?.align ?? 'start';
  const gap = options?.gap ?? 4;
  const padding = options?.padding ?? 8;
  const autoFlip = options?.autoFlip ?? true;

  const anchorLeft = anchorRect.left;
  const anchorRight =
    anchorRect.right ??
    (anchorRect.width !== undefined ? anchorRect.left + anchorRect.width : anchorRect.left);
  const anchorTop = anchorRect.top;
  const anchorBottom =
    anchorRect.bottom ??
    (anchorRect.height !== undefined ? anchorRect.top + anchorRect.height : anchorRect.top);

  const rawLeft =
    align === 'center' ? (anchorLeft + anchorRight) / 2 - overlaySize.width / 2 : anchorLeft;
  const maxLeft = Math.max(padding, viewport.width - overlaySize.width - padding);
  const left = Math.max(padding, Math.min(rawLeft, maxLeft));

  const belowTop = anchorBottom + gap;
  const aboveTop = anchorTop - overlaySize.height - gap;
  const maxTop = Math.max(padding, viewport.height - overlaySize.height - padding);

  let resolvedPlacement: 'below' | 'above' = placement;
  let rawTop: number;

  if (placement === 'below') {
    const overflowsBottom = belowTop + overlaySize.height > viewport.height - padding;
    if (autoFlip && overflowsBottom) {
      const spaceAbove = anchorTop - padding;
      const spaceBelow = viewport.height - padding - anchorBottom;
      if (aboveTop >= padding || spaceAbove > spaceBelow) {
        resolvedPlacement = 'above';
        rawTop = aboveTop;
      } else {
        rawTop = belowTop;
      }
    } else {
      rawTop = belowTop;
    }
  } else {
    const overflowsTop = aboveTop < padding;
    if (autoFlip && overflowsTop) {
      const spaceAbove = anchorTop - padding;
      const spaceBelow = viewport.height - padding - anchorBottom;
      if (belowTop + overlaySize.height <= viewport.height - padding || spaceBelow > spaceAbove) {
        resolvedPlacement = 'below';
        rawTop = belowTop;
      } else {
        rawTop = aboveTop;
      }
    } else {
      rawTop = aboveTop;
    }
  }

  const top = Math.max(padding, Math.min(rawTop, maxTop));
  return { left, top, placement: resolvedPlacement };
}

export type OverlayAnchor =
  | HTMLElement
  | OverlayRect
  | (() => HTMLElement | OverlayRect | null | undefined);

export type OverlayDismissReason =
  | 'outside-click'
  | 'escape'
  | 'scroll'
  | 'blur'
  | 'programmatic';

export interface FloatingOverlayOptions extends ComputeOverlayPositionOptions {
  doc: Document;
  el: HTMLElement;
  estimatedSize?: OverlaySize;
  measureElement?: boolean;
  ignoredOutsideEls?: () => readonly (HTMLElement | null | undefined)[];
  blurTargets?: readonly (EventTarget | null | undefined)[];
  dismissOnOutsideClick?: boolean;
  dismissOnEscape?: boolean;
  dismissOnScroll?: boolean;
  dismissOnBlur?: boolean;
  removeOnClose?: boolean;
  onClose?: (reason: OverlayDismissReason) => void;
}

export interface OverlayOpenOptions extends ComputeOverlayPositionOptions {
  estimatedSize?: OverlaySize;
}

export interface FloatingOverlayHandle {
  readonly el: HTMLElement;
  open(anchor: OverlayAnchor, overrideOptions?: OverlayOpenOptions): void;
  reposition(anchor: OverlayAnchor, overrideOptions?: OverlayOpenOptions): void;
  close(reason?: OverlayDismissReason): void;
  isOpen(): boolean;
  destroy(): void;
}

const DEFAULT_SIZE: OverlaySize = { width: 240, height: 240 };

function resolveAnchorRect(anchor: OverlayAnchor): OverlayRect | null {
  const resolved = typeof anchor === 'function' ? anchor() : anchor;
  if (!resolved) return null;
  if (typeof (resolved as HTMLElement).getBoundingClientRect === 'function') {
    return (resolved as HTMLElement).getBoundingClientRect();
  }
  return resolved as OverlayRect;
}

export function createFloatingOverlay(options: FloatingOverlayOptions): FloatingOverlayHandle {
  const {
    doc,
    el,
    estimatedSize = DEFAULT_SIZE,
    measureElement = false,
    ignoredOutsideEls,
    blurTargets,
    dismissOnOutsideClick = true,
    dismissOnEscape = true,
    dismissOnScroll = true,
    dismissOnBlur = true,
    removeOnClose = false,
    onClose,
    ...defaultPosOpts
  } = options;

  const win = doc.defaultView;
  let openState = false;
  let listenersAttached = false;
  let destroyed = false;

  if (!removeOnClose) {
    el.hidden = true;
  }

  const isIgnoredTarget = (target: Node | null): boolean => {
    if (!target) return false;
    if (el.contains(target)) return true;
    const ignored = ignoredOutsideEls?.();
    if (ignored) {
      for (const ig of ignored) {
        if (ig && ig.contains(target)) return true;
      }
    }
    return false;
  };

  const onDocMouseDown = (e: MouseEvent) => {
    if (!openState || !dismissOnOutsideClick) return;
    const target = e.target as Node | null;
    if (!target || isIgnoredTarget(target)) return;
    close('outside-click');
  };

  const onDocKeyDown = (e: KeyboardEvent) => {
    if (openState && dismissOnEscape && e.key === 'Escape') {
      close('escape');
    }
  };

  const onScroll = (e: Event) => {
    if (!openState || !dismissOnScroll) return;
    const target = e.target as Node | null;
    if (target && target instanceof Node && el.contains(target)) return;
    close('scroll');
  };

  const onBlur = (e: Event) => {
    if (!openState || !dismissOnBlur) return;
    const next = (e as FocusEvent).relatedTarget as Node | null | undefined;
    if (next && isIgnoredTarget(next)) return;
    close('blur');
  };

  const attachListeners = () => {
    if (listenersAttached) return;
    listenersAttached = true;
    doc.addEventListener('mousedown', onDocMouseDown);
    doc.addEventListener('keydown', onDocKeyDown);
    win?.addEventListener('scroll', onScroll, true);
    win?.addEventListener('blur', onBlur);
    if (blurTargets) {
      for (const t of blurTargets) {
        t?.addEventListener('blur', onBlur);
      }
    }
  };

  const detachListeners = () => {
    if (!listenersAttached) return;
    listenersAttached = false;
    doc.removeEventListener('mousedown', onDocMouseDown);
    doc.removeEventListener('keydown', onDocKeyDown);
    win?.removeEventListener('scroll', onScroll, true);
    win?.removeEventListener('blur', onBlur);
    if (blurTargets) {
      for (const t of blurTargets) {
        t?.removeEventListener('blur', onBlur);
      }
    }
  };

  const reposition = (anchor: OverlayAnchor, overrideOptions?: OverlayOpenOptions) => {
    if (destroyed) return;
    const rect = resolveAnchorRect(anchor);
    if (!rect) return;

    const fallbackSize = overrideOptions?.estimatedSize ?? estimatedSize;
    const overlaySize: OverlaySize = measureElement
      ? {
          width: el.offsetWidth > 0 ? el.offsetWidth : fallbackSize.width,
          height: el.offsetHeight > 0 ? el.offsetHeight : fallbackSize.height,
        }
      : fallbackSize;

    const viewport: ViewportSize = {
      width: win?.innerWidth ?? 1024,
      height: win?.innerHeight ?? 768,
    };

    const { left, top } = computeOverlayPosition(rect, overlaySize, viewport, {
      ...defaultPosOpts,
      ...overrideOptions,
    });
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  };

  const open = (anchor: OverlayAnchor, overrideOptions?: OverlayOpenOptions) => {
    if (destroyed) return;
    if (!el.isConnected) {
      doc.body.appendChild(el);
    }
    el.hidden = false;
    reposition(anchor, overrideOptions);
    if (!openState) {
      openState = true;
      attachListeners();
    }
  };

  const close = (reason: OverlayDismissReason = 'programmatic') => {
    if (!openState) {
      if (removeOnClose) {
        el.remove();
      } else {
        el.hidden = true;
      }
      return;
    }
    openState = false;
    detachListeners();
    if (removeOnClose) {
      el.remove();
    } else {
      el.hidden = true;
    }
    onClose?.(reason);
  };

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    openState = false;
    detachListeners();
    el.remove();
  };

  return {
    el,
    open,
    reposition,
    close,
    isOpen: () => openState,
    destroy,
  };
}
