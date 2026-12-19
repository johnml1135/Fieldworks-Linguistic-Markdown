export interface HighlightedTextareaOptions {
  doc: Document;
  className?: string;
  wrapperClassName?: string;
  placeholder?: string;
  readOnly?: boolean;
  autoResize?: boolean;
  minRows?: number;
  highlight: (value: string) => string;
  onInput?: (value: string) => void;
  onKeyDown?: (e: KeyboardEvent) => void;
  onBlur?: () => void;
  onFocus?: () => void;
}

export interface HighlightedTextareaHandle {
  wrapper: HTMLDivElement;
  textarea: HTMLTextAreaElement;
  pre: HTMLPreElement;
  code: HTMLElement;
  setValue(value: string): void;
  getValue(): string;
  setReadOnly(readOnly: boolean): void;
  syncHighlight(): void;
  syncScroll(): void;
  autoSize(): void;
  destroy(): void;
}

export function createHighlightedTextarea(
  options: HighlightedTextareaOptions,
): HighlightedTextareaHandle {
  const { doc, highlight, autoResize = false, minRows = 2 } = options;

  const wrapper = doc.createElement('div');
  wrapper.className = options.wrapperClassName
    ? `fwmd-code-overlay ${options.wrapperClassName}`
    : 'fwmd-code-overlay';
  if (autoResize) {
    wrapper.classList.add('is-auto-resize');
  }

  const pre = doc.createElement('pre');
  pre.className = 'fwmd-code-highlight';
  pre.setAttribute('aria-hidden', 'true');

  const code = doc.createElement('code');
  pre.appendChild(code);

  const textarea = doc.createElement('textarea');
  textarea.className = options.className
    ? `fwmd-code-input ${options.className}`
    : 'fwmd-code-input';
  textarea.spellcheck = false;
  if (options.placeholder) textarea.placeholder = options.placeholder;
  if (options.readOnly !== undefined) textarea.readOnly = options.readOnly;

  wrapper.appendChild(pre);
  wrapper.appendChild(textarea);

  const syncHighlight = () => {
    const val = textarea.value;
    const html = highlight(val);
    code.innerHTML = val.endsWith('\n') ? `${html}\n` : html;
  };

  const syncScroll = () => {
    pre.scrollTop = textarea.scrollTop;
    pre.scrollLeft = textarea.scrollLeft;
  };

  const autoSize = () => {
    if (!autoResize) return;
    const rows = Math.max(minRows, textarea.value.split('\n').length);
    textarea.rows = rows;
    if (textarea.style) {
      textarea.style.height = 'auto';
      if (textarea.scrollHeight > 0) {
        textarea.style.height = `${textarea.scrollHeight}px`;
      }
      if (pre.style) {
        pre.style.height = textarea.style.height;
      }
    }
  };

  const handleInput = () => {
    syncHighlight();
    autoSize();
    syncScroll();
    options.onInput?.(textarea.value);
  };

  const handleScroll = () => syncScroll();
  const handleKeyDown = (e: KeyboardEvent) => options.onKeyDown?.(e);
  const handleBlur = () => options.onBlur?.();
  const handleFocus = () => options.onFocus?.();

  textarea.addEventListener('input', handleInput);
  textarea.addEventListener('scroll', handleScroll);
  if (options.onKeyDown) textarea.addEventListener('keydown', handleKeyDown);
  if (options.onBlur) textarea.addEventListener('blur', handleBlur);
  if (options.onFocus) textarea.addEventListener('focus', handleFocus);

  let resizeObserver: ResizeObserver | null = null;
  let resizeRaf: number | null = null;
  if (autoResize && typeof ResizeObserver === 'function') {
    let lastObservedWidth = -1;
    resizeObserver = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width ?? wrapper.clientWidth ?? 0;
      if (w > 0 && w !== lastObservedWidth) {
        lastObservedWidth = w;
        if (typeof requestAnimationFrame === 'function') {
          if (resizeRaf !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(resizeRaf);
          }
          resizeRaf = requestAnimationFrame(() => {
            resizeRaf = null;
            autoSize();
            syncScroll();
          });
        } else {
          autoSize();
          syncScroll();
        }
      }
    });
    resizeObserver.observe(wrapper);
  }

  return {
    wrapper,
    textarea,
    pre,
    code,
    setValue(value: string) {
      textarea.value = value;
      syncHighlight();
      autoSize();
      syncScroll();
    },
    getValue() {
      return textarea.value;
    },
    setReadOnly(readOnly: boolean) {
      textarea.readOnly = readOnly;
    },
    syncHighlight,
    syncScroll,
    autoSize,
    destroy() {
      if (resizeRaf !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(resizeRaf);
        resizeRaf = null;
      }
      resizeObserver?.disconnect();
      resizeObserver = null;
      textarea.removeEventListener('input', handleInput);
      textarea.removeEventListener('scroll', handleScroll);
      if (options.onKeyDown) textarea.removeEventListener('keydown', handleKeyDown);
      if (options.onBlur) textarea.removeEventListener('blur', handleBlur);
      if (options.onFocus) textarea.removeEventListener('focus', handleFocus);
      wrapper.remove();
    },
  };
}
