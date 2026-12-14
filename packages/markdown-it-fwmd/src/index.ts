// markdown-it-fwmd: FieldWorks Linguistic Markdown for markdown-it. The default export is the plugin.
export { default } from './plugin.js';
export { fwmdSyntax, readMeta } from './plugin.js';
export type { Ctx } from './plugin.js';
export { check } from './check.js';
export type { Diagnostic, CheckOptions } from './check.js';
export { resolveWritingSystem, parseFrontMatter } from './ws.js';
export type { ResolvedWs, KeyboardRef, Meta } from './ws.js';
