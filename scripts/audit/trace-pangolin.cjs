// Inspect the public font catalogue directly. Do not evaluate source or print CMS records.
import('../font-library.manifest.js').then(({ FONT_LIBRARY }) => {
  console.log('Font library size:', FONT_LIBRARY.length);
  console.log('Pangolin available:', FONT_LIBRARY.some(font => font.id === 'pangolin'));
}).catch(error => { console.error(error.message); process.exitCode = 1; });
