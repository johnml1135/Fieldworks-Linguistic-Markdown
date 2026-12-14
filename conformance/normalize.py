"""Normalise HTML so implementations compare on structure, text, lang/dir/class/id/href/style only."""
import re
from html.parser import HTMLParser
from html import escape

VOID = {"br", "hr", "img", "input", "meta", "link"}
DROP_ATTRS = {"data-pos"}
HEADINGS = {"h1", "h2", "h3", "h4", "h5", "h6"}
DROP_TAGS = {"colgroup", "tbody", "thead"}  # table furniture that differs between writers


class _N(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out = []

    def handle_starttag(self, tag, attrs):
        if tag in DROP_TAGS:
            return
        d = {}
        for k, v in attrs:
            if k in DROP_ATTRS:
                continue
            v = v or ""
            if tag in HEADINGS and k == "id":
                continue  # heading auto-ids are not part of the contract
            if tag == "ol" and k == "type" and v == "1":
                continue
            if k == "class":
                v = " ".join(sorted(v.split()))
                if not v or tag == "tr" and v in ("header", "odd", "even"):
                    continue
            if k == "style":
                v = re.sub(r"\s+", " ", v.strip().rstrip(";"))
                if tag in ("th", "td") and v.startswith("text-align"):
                    continue
            d[k] = v
        attr = "".join(f' {k}="{escape(v, quote=True)}"' for k, v in sorted(d.items()))
        self.out.append(f"<{tag}{attr}>")

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        if tag in DROP_TAGS or tag in VOID:
            return
        self.out.append(f"</{tag}>")

    def handle_data(self, data):
        self.out.append(escape(data, quote=False))


def normalize(html: str) -> str:
    p = _N()
    p.feed(html)
    s = "".join(p.out)
    s = re.sub(r"\s+", " ", s)
    s = re.sub(r">\s+<", "><", s)
    s = re.sub(r"\s+</", "</", s)
    s = re.sub(r"(<(?:p|td|th|li|span|a|div)(?: [^>]*)?>)\s+", r"\1", s)
    # one element per line for readable diffs
    s = re.sub(r"(</(?:p|div|table|tr|ul|ol|li|pre|blockquote|h[1-6])>)", r"\1\n", s)
    s = re.sub(r"(<(?:table|tr|ul|ol|div|p|li|h[1-6]|blockquote)(?: [^>]*)?>)", r"\n\1", s)
    return "\n".join(l.strip() for l in s.splitlines() if l.strip()) + "\n"
