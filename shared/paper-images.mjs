// The document preload and React must agree on the exact candidate, including DPR.
function paperImage(name, mobile, desktop, widths) {
  const path = '/images/paper/' + name + '-';
  return {
    href: path + widths.at(-1) + '.webp',
    imageSrcSet: widths.map(w => path + w + '.webp ' + w + 'w').join(', '),
    imageSizes: '(max-width: 760px) ' + mobile + 'vw, ' + desktop,
    priority: true,
    earlyHints: false,
  };
}

export const paperImages = {
  book: paperImage('book', 148, 'min(100vw, 1380px)', [640, 920, 1232, 1586]),
  lighthouse: paperImage('lighthouse', 157.9, 'min(100vw, 1710px)', [640, 920, 1232, 1586]),
  frames: paperImage('frames', 146, 'min(78vw, 1076.4px)', [640, 920, 1024]),
};
