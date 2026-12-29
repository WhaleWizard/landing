// pnpm exec node scripts/book-image-variants.mjs
// Produce responsive derivatives only. Keep the artwork and its alpha intact.
import sharp from 'sharp';
import { mkdir, writeFile } from 'node:fs/promises';

const root = 'public/images/ww-book-1/';
const path = '/images/ww-book-1/small/';
const variants = {};
await mkdir('public' + path, { recursive: true });
for (const [width, files] of [
  [540, Array.from({length:7}, (_,i) => 'edges/cotton-' + i)],
  [320, ['a','b','c'].map(key => 'images/home-paper/reels-' + key)],
  [864, [
    'images/home-paper/apps-composition', 'images/home-paper/complex-lamp',
    'images/home-paper/meta-composition', 'art/concierge',
    'art/advice', 'art/schools-preview', 'art/meta-preview', 'art/consult',
  ]],
]) {
  for (const file of files) {
    const source = sharp(root + file + '.webp');
    const original = await source.metadata();
    const name = file.split('/').pop() + '.webp';
    const info = await source.resize({width, withoutEnlargement:true})
      .webp({ quality: 87, effort: 6, alphaQuality: 100 }).toFile('public' + path + name);
    variants['/images/ww-book-1/' + file + '.webp'] = { width: info.width, originalWidth: original.width, src: path + name };
    console.log(name, info.width, info.size);
  }
}
await writeFile('src/app/components/book/variants.json', JSON.stringify(variants, null, 2) + '\n');
