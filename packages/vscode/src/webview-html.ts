export interface WebviewHtmlOptions {
  cspSource: string;
  scriptUri: string;
  styleUri: string;
  nonce: string;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildWebviewHtml({
  cspSource,
  scriptUri,
  styleUri,
  nonce,
}: WebviewHtmlOptions): string {
  const csp = [
    "default-src 'none'",
    `img-src ${cspSource} https: data:`,
    `style-src ${cspSource} 'unsafe-inline'`,
    `font-src ${cspSource} data:`,
    `script-src 'nonce-${nonce}';`,
  ].join('; ');

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    `<meta http-equiv="Content-Security-Policy" content="${escapeHtmlAttr(csp)}">`,
    `<link rel="stylesheet" href="${escapeHtmlAttr(styleUri)}">`,
    '<title>FieldWorks Markdown Editor</title>',
    '</head>',
    '<body>',
    '<div id="app"></div>',
    `<script nonce="${escapeHtmlAttr(nonce)}" src="${escapeHtmlAttr(scriptUri)}"></script>`,
    '</body>',
    '</html>',
  ].join('\n');
}
