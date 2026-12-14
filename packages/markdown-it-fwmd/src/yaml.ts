// Minimal YAML for FWMD front matter: nested maps, plain/quoted scalars, one-level flow maps.
export type Meta = { [key: string]: string | Meta };

function unquote(v: string): string {
  v = v.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  return v;
}

function flowMap(v: string): Meta {
  const out: Meta = {};
  const inner = v.trim().slice(1, -1);
  for (const part of inner.split(',')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    out[unquote(part.slice(0, i))] = unquote(part.slice(i + 1));
  }
  return out;
}

export function parseYaml(text: string): Meta {
  const root: Meta = {};
  const stack: { indent: number; map: Meta }[] = [{ indent: -1, map: root }];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;
    const m = /^([^:]+?):(?:\s+(.*))?$/.exec(raw.trim());
    if (!m) continue;
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
    const parent = stack[stack.length - 1].map;
    const key = unquote(m[1]);
    const val = m[2] === undefined ? '' : m[2];
    if (val === '') {
      const child: Meta = {};
      parent[key] = child;
      stack.push({ indent, map: child });
    } else if (val.trim().startsWith('{')) {
      parent[key] = flowMap(val);
    } else {
      parent[key] = unquote(val);
    }
  }
  return root;
}

// Returns the metadata and the source without the front matter, or null meta when there is none.
export function splitFrontMatter(src: string): { meta: Meta | null; body: string; lines: number } {
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(src);
  if (!m) return { meta: null, body: src, lines: 0 };
  return { meta: parseYaml(m[1]), body: src.slice(m[0].length), lines: m[0].split('\n').length - 1 };
}
