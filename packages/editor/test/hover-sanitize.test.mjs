import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderHoverContent } from '../dist/index.js';

function createMockDoc() {
  class MockNode {
    constructor(nodeType, tagName = '') {
      this.nodeType = nodeType;
      this.tagName = tagName;
      this.children = [];
      this.attrs = new Map();
      this.listeners = new Map();
      this.nodeValue = '';
    }
    appendChild(child) {
      if (child.nodeType === 11) {
        for (const c of child.children) this.children.push(c);
      } else {
        this.children.push(child);
      }
      return child;
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    }
    getAttribute(k) {
      return this.attrs.get(k) ?? null;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(ev) {
      for (const fn of this.listeners.get(ev.type) ?? []) {
        fn(ev);
      }
    }
    get textContent() {
      if (this.nodeType === 3) return this.nodeValue;
      return this.children.map((c) => c.textContent).join('');
    }
    set textContent(val) {
      this.children = [];
      const t = new MockNode(3);
      t.nodeValue = String(val ?? '');
      this.children.push(t);
    }
  }

  function findAll(root, pred, out = []) {
    for (const c of root.children) {
      if (pred(c)) out.push(c);
      findAll(c, pred, out);
    }
    return out;
  }

  return {
    createElement(tag) {
      return new MockNode(1, tag.toUpperCase());
    },
    createTextNode(txt) {
      const n = new MockNode(3);
      n.nodeValue = String(txt ?? '');
      return n;
    },
    createDocumentFragment() {
      return new MockNode(11, '#fragment');
    },
    findAll,
  };
}

const VERN_TAMIL_HOVER =
  '<div><div style="color:var(--vscode-descriptionForeground)"><small>parsed (1)</small></div>' +
  '<table><tr><th align="left">Morpheme</th><th align="left" colspan="2">Gloss</th></tr>' +
  '<tr><td title="root">வீடு</td><td align="center">house</td><td>N</td></tr></table>' +
  '<table><tr><td>வீட்டிலிருந்து</td><td>house-ABL</td></tr></table>' +
  '<div><a href="command:vern.showAnalysis?%5B%22123%22%5D" style="color:var(--vscode-textLink-foreground)">Open in panel</a></div></div>';

test('renderHoverContent renders Vern Tamil HTML safely when trusted: true', () => {
  const doc = createMockDoc();
  const clicked = [];
  const frag = renderHoverContent(
    doc,
    { contents: VERN_TAMIL_HOVER, isHtml: true, trusted: true },
    (uri) => clicked.push(uri),
  );

  const tables = doc.findAll(frag, (n) => n.tagName === 'TABLE');
  assert.equal(tables.length, 2, 'expected 2 rendered tables');

  const styledDiv = doc.findAll(frag, (n) => n.tagName === 'DIV' && n.getAttribute('style'))[0];
  assert.ok(styledDiv);
  assert.equal(styledDiv.getAttribute('style'), 'color:var(--vscode-descriptionForeground)');

  const thColspan = doc.findAll(frag, (n) => n.tagName === 'TH' && n.getAttribute('colspan'))[0];
  assert.equal(thColspan.getAttribute('colspan'), '2');
  assert.equal(thColspan.getAttribute('align'), 'left');

  const tdTitled = doc.findAll(frag, (n) => n.tagName === 'TD' && n.getAttribute('title'))[0];
  assert.equal(tdTitled.getAttribute('title'), 'root');

  const link = doc.findAll(frag, (n) => n.tagName === 'A')[0];
  assert.ok(link);
  assert.equal(link.getAttribute('href'), 'command:vern.showAnalysis?%5B%22123%22%5D');
  assert.equal(link.getAttribute('style'), 'color:var(--vscode-textLink-foreground)');

  let prevented = false;
  let stopped = false;
  link.dispatchEvent({
    type: 'click',
    preventDefault: () => {
      prevented = true;
    },
    stopPropagation: () => {
      stopped = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.deepEqual(clicked, ['command:vern.showAnalysis?%5B%22123%22%5D']);
});

test('renderHoverContent drops command: links when trusted is false and strips XSS vectors', () => {
  const doc = createMockDoc();
  const clicked = [];
  const malicious =
    '<div onclick="alert(1)"><script>alert(1)</script>' +
    '<iframe src="https://evil.test"></iframe>' +
    '<img src="x" onerror="alert(2)">' +
    '<svg onload="alert(3)"><circle /></svg>' +
    '<a href="javascript:alert(4)">bad-js</a>' +
    '<a href="command:vern.showAnalysis?%5B%5D">untrusted-cmd</a>' +
    '<a href="https://example.com" style="background:url(https://evil); color:red; position:fixed">good</a>' +
    '</div>';

  const frag = renderHoverContent(
    doc,
    { contents: malicious, isHtml: true, trusted: false },
    (uri) => clicked.push(uri),
  );

  assert.equal(doc.findAll(frag, (n) => n.tagName === 'SCRIPT').length, 0);
  assert.equal(doc.findAll(frag, (n) => n.tagName === 'IFRAME').length, 0);
  assert.equal(doc.findAll(frag, (n) => n.tagName === 'IMG').length, 0);
  assert.equal(doc.findAll(frag, (n) => n.tagName === 'SVG').length, 0);

  const divs = doc.findAll(frag, (n) => n.tagName === 'DIV');
  assert.equal(divs[0].getAttribute('onclick'), null);

  const links = doc.findAll(frag, (n) => n.tagName === 'A');
  assert.equal(links[0].getAttribute('href'), null, 'javascript: href must be dropped');
  assert.equal(links[1].getAttribute('href'), null, 'untrusted command: href must be dropped');
  assert.equal(links[2].getAttribute('href'), 'https://example.com');
  assert.equal(links[2].getAttribute('target'), '_blank');
  assert.equal(links[2].getAttribute('rel'), 'noopener noreferrer');
  assert.equal(links[2].getAttribute('style'), 'color:red', 'unsafe style props/url() must be dropped');

  links[1].dispatchEvent({ type: 'click', preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(clicked, []);
});

test('renderHoverContent renders plain Markdown safely when isHtml is false', () => {
  const doc = createMockDoc();
  const frag = renderHoverContent(doc, {
    contents: '**bold** *italic* `code` [docs](https://example.com) <div>literal</div>',
    isHtml: false,
  });

  assert.equal(doc.findAll(frag, (n) => n.tagName === 'STRONG')[0].textContent, 'bold');
  assert.equal(doc.findAll(frag, (n) => n.tagName === 'EM')[0].textContent, 'italic');
  assert.equal(doc.findAll(frag, (n) => n.tagName === 'CODE')[0].textContent, 'code');
  const a = doc.findAll(frag, (n) => n.tagName === 'A')[0];
  assert.equal(a.getAttribute('href'), 'https://example.com');
  assert.equal(doc.findAll(frag, (n) => n.tagName === 'DIV').length, 0, 'raw HTML tags must stay literal text');
  assert.ok(frag.textContent.includes('<div>literal</div>'));
});
