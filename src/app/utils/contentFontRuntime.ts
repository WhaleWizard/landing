/*
 * СГЕНЕРИРОВАННЫЙ ФАЙЛ. Не править руками.
 * Источник: scripts/font-library.manifest.js
 * Пересборка: node scripts/build-font-library.js
 *
 * Компактная runtime-карта шрифтов для публичных страниц без описаний и весов админки.
 */

export type ContentFontCategory = 'sans' | 'serif' | 'handwritten' | 'display' | 'mono';
export type ContentFontWeight = 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;

export type ContentFontRuntimeDefinition = {
  id: string;
  cssFamily: string;
  category: ContentFontCategory;
  bodySafe: boolean;
};

export const CONTENT_FONT_RUNTIME_CATALOG = [
  { id: 'auto', cssFamily: '', category: 'sans', bodySafe: true },
  { id: 'inter', cssFamily: '"Inter Variable"', category: 'sans', bodySafe: true },
  { id: 'arsenal', cssFamily: '"WW Arsenal"', category: 'sans', bodySafe: true },
  { id: 'comfortaa', cssFamily: '"WW Comfortaa"', category: 'sans', bodySafe: false },
  { id: 'commissioner', cssFamily: '"WW Commissioner"', category: 'sans', bodySafe: true },
  { id: 'cuprum', cssFamily: '"WW Cuprum"', category: 'sans', bodySafe: true },
  { id: 'exo-2', cssFamily: '"WW Exo 2"', category: 'sans', bodySafe: true },
  { id: 'fira-sans', cssFamily: '"WW Fira Sans"', category: 'sans', bodySafe: true },
  { id: 'geologica', cssFamily: '"WW Geologica"', category: 'sans', bodySafe: true },
  { id: 'golos-text', cssFamily: '"WW Golos Text"', category: 'sans', bodySafe: true },
  { id: 'jost', cssFamily: '"WW Jost"', category: 'sans', bodySafe: true },
  { id: 'manrope', cssFamily: '"WW Manrope"', category: 'sans', bodySafe: true },
  { id: 'montserrat', cssFamily: '"WW Montserrat"', category: 'sans', bodySafe: true },
  { id: 'nunito', cssFamily: '"WW Nunito"', category: 'sans', bodySafe: true },
  { id: 'nunito-sans', cssFamily: '"WW Nunito Sans"', category: 'sans', bodySafe: true },
  { id: 'onest', cssFamily: '"WW Onest"', category: 'sans', bodySafe: true },
  { id: 'open-sans', cssFamily: '"WW Open Sans"', category: 'sans', bodySafe: true },
  { id: 'oswald', cssFamily: '"WW Oswald"', category: 'sans', bodySafe: false },
  { id: 'play', cssFamily: '"WW Play"', category: 'sans', bodySafe: true },
  { id: 'pt-sans', cssFamily: '"WW PT Sans"', category: 'sans', bodySafe: true },
  { id: 'pt-sans-narrow', cssFamily: '"WW PT Sans Narrow"', category: 'sans', bodySafe: true },
  { id: 'raleway', cssFamily: '"WW Raleway"', category: 'sans', bodySafe: true },
  { id: 'roboto', cssFamily: '"WW Roboto"', category: 'sans', bodySafe: true },
  { id: 'roboto-condensed', cssFamily: '"WW Roboto Condensed"', category: 'sans', bodySafe: true },
  { id: 'rubik', cssFamily: '"WW Rubik"', category: 'sans', bodySafe: true },
  { id: 'russo-one', cssFamily: '"WW Russo One"', category: 'sans', bodySafe: false },
  { id: 'scada', cssFamily: '"WW Scada"', category: 'sans', bodySafe: true },
  { id: 'sofia-sans', cssFamily: '"WW Sofia Sans"', category: 'sans', bodySafe: true },
  { id: 'tektur', cssFamily: '"WW Tektur"', category: 'sans', bodySafe: false },
  { id: 'ubuntu', cssFamily: '"WW Ubuntu"', category: 'sans', bodySafe: true },
  { id: 'wix-madefor-display', cssFamily: '"WW Wix Madefor Display"', category: 'sans', bodySafe: true },
  { id: 'alegreya', cssFamily: '"WW Alegreya"', category: 'serif', bodySafe: true },
  { id: 'alice', cssFamily: '"WW Alice"', category: 'serif', bodySafe: true },
  { id: 'bitter', cssFamily: '"WW Bitter"', category: 'serif', bodySafe: true },
  { id: 'eb-garamond', cssFamily: '"WW EB Garamond"', category: 'serif', bodySafe: true },
  { id: 'kurale', cssFamily: '"WW Kurale"', category: 'serif', bodySafe: true },
  { id: 'ledger', cssFamily: '"WW Ledger"', category: 'serif', bodySafe: true },
  { id: 'literata', cssFamily: '"WW Literata"', category: 'serif', bodySafe: true },
  { id: 'lora', cssFamily: '"WW Lora"', category: 'serif', bodySafe: true },
  { id: 'merriweather', cssFamily: '"WW Merriweather"', category: 'serif', bodySafe: true },
  { id: 'old-standard-tt', cssFamily: '"WW Old Standard TT"', category: 'serif', bodySafe: true },
  { id: 'podkova', cssFamily: '"WW Podkova"', category: 'serif', bodySafe: true },
  { id: 'pt-serif', cssFamily: '"WW PT Serif"', category: 'serif', bodySafe: true },
  { id: 'roboto-serif', cssFamily: '"WW Roboto Serif"', category: 'serif', bodySafe: true },
  { id: 'vollkorn', cssFamily: '"WW Vollkorn"', category: 'serif', bodySafe: true },
  { id: 'anonymous-pro', cssFamily: '"WW Anonymous Pro"', category: 'mono', bodySafe: true },
  { id: 'cousine', cssFamily: '"WW Cousine"', category: 'mono', bodySafe: true },
  { id: 'fira-code', cssFamily: '"WW Fira Code"', category: 'mono', bodySafe: true },
  { id: 'fira-mono', cssFamily: '"WW Fira Mono"', category: 'mono', bodySafe: true },
  { id: 'ibm-plex-mono', cssFamily: '"WW IBM Plex Mono"', category: 'mono', bodySafe: true },
  { id: 'jetbrains-mono', cssFamily: '"WW JetBrains Mono"', category: 'mono', bodySafe: true },
  { id: 'martian-mono', cssFamily: '"WW Martian Mono"', category: 'mono', bodySafe: false },
  { id: 'noto-sans-mono', cssFamily: '"WW Noto Sans Mono"', category: 'mono', bodySafe: true },
  { id: 'pt-mono', cssFamily: '"WW PT Mono"', category: 'mono', bodySafe: true },
  { id: 'roboto-mono', cssFamily: '"WW Roboto Mono"', category: 'mono', bodySafe: true },
  { id: 'source-code-pro', cssFamily: '"WW Source Code Pro"', category: 'mono', bodySafe: true },
  { id: 'ubuntu-sans-mono', cssFamily: '"WW Ubuntu Sans Mono"', category: 'mono', bodySafe: true },
  { id: 'cormorant-garamond', cssFamily: '"WW Cormorant Garamond"', category: 'display', bodySafe: false },
  { id: 'forum', cssFamily: '"WW Forum"', category: 'display', bodySafe: false },
  { id: 'kelly-slab', cssFamily: '"WW Kelly Slab"', category: 'display', bodySafe: false },
  { id: 'oranienbaum', cssFamily: '"WW Oranienbaum"', category: 'display', bodySafe: false },
  { id: 'playfair-display', cssFamily: '"WW Playfair Display"', category: 'display', bodySafe: false },
  { id: 'prata', cssFamily: '"WW Prata"', category: 'display', bodySafe: false },
  { id: 'rubik-distressed', cssFamily: '"WW Rubik Distressed"', category: 'display', bodySafe: false },
  { id: 'rubik-glitch', cssFamily: '"WW Rubik Glitch"', category: 'display', bodySafe: false },
  { id: 'rubik-iso', cssFamily: '"WW Rubik Iso"', category: 'display', bodySafe: false },
  { id: 'rubik-marker-hatch', cssFamily: '"WW Rubik Marker Hatch"', category: 'display', bodySafe: false },
  { id: 'rubik-mono-one', cssFamily: '"WW Rubik Mono One"', category: 'display', bodySafe: false },
  { id: 'rubik-moonrocks', cssFamily: '"WW Rubik Moonrocks"', category: 'display', bodySafe: false },
  { id: 'rubik-puddles', cssFamily: '"WW Rubik Puddles"', category: 'display', bodySafe: false },
  { id: 'rubik-spray-paint', cssFamily: '"WW Rubik Spray Paint"', category: 'display', bodySafe: false },
  { id: 'rubik-vinyl', cssFamily: '"WW Rubik Vinyl"', category: 'display', bodySafe: false },
  { id: 'rubik-wet-paint', cssFamily: '"WW Rubik Wet Paint"', category: 'display', bodySafe: false },
  { id: 'ruslan-display', cssFamily: '"WW Ruslan Display"', category: 'display', bodySafe: false },
  { id: 'seymour-one', cssFamily: '"WW Seymour One"', category: 'display', bodySafe: false },
  { id: 'stalinist-one', cssFamily: '"WW Stalinist One"', category: 'display', bodySafe: false },
  { id: 'tenor-sans', cssFamily: '"WW Tenor Sans"', category: 'display', bodySafe: false },
  { id: 'unbounded', cssFamily: '"WW Unbounded"', category: 'display', bodySafe: false },
  { id: 'underdog', cssFamily: '"WW Underdog"', category: 'display', bodySafe: false },
  { id: 'yeseva-one', cssFamily: '"WW Yeseva One"', category: 'display', bodySafe: false },
  { id: 'bad-script', cssFamily: '"WW Bad Script"', category: 'handwritten', bodySafe: false },
  { id: 'caveat', cssFamily: '"WW Caveat"', category: 'handwritten', bodySafe: false },
  { id: 'lobster', cssFamily: '"WW Lobster"', category: 'handwritten', bodySafe: false },
  { id: 'marck-script', cssFamily: '"WW Marck Script"', category: 'handwritten', bodySafe: false },
  { id: 'neucha', cssFamily: '"WW Neucha"', category: 'handwritten', bodySafe: false },
  { id: 'pacifico', cssFamily: '"WW Pacifico"', category: 'handwritten', bodySafe: false },
  { id: 'pangolin', cssFamily: '"WW Pangolin"', category: 'handwritten', bodySafe: false },
  { id: 'shantell-sans', cssFamily: '"WW Shantell Sans"', category: 'handwritten', bodySafe: false },
] as const satisfies readonly ContentFontRuntimeDefinition[];

export type ContentFontId = (typeof CONTENT_FONT_RUNTIME_CATALOG)[number]['id'];
export type ContentFontRuntime = (typeof CONTENT_FONT_RUNTIME_CATALOG)[number];
