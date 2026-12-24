// CMS-supplied dollar sequences must be copied verbatim, not interpreted as replacement tokens.
export function insertBeforeHtmlAnchor(html, anchor, prefix) {
  return html.replace(anchor, () => prefix + anchor);
}
export function insertBeforeHeadClose(html, tag) {
  if (!html.includes('</head>')) return tag + '\n' + html;
  return insertBeforeHtmlAnchor(html, '</head>', '  ' + tag + '\n');
}
