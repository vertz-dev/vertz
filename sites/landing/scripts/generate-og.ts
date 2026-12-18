/**
 * Regenerates `public/og.png` (1200×630 social card) with Satori + resvg.
 *
 * Not part of `build`: it downloads the fonts from Google Fonts (Satori can't
 * read woff2). Run it when the card copy changes and commit the PNG:
 *
 *   node --experimental-strip-types scripts/generate-og.ts
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';

const WIDTH = 1200;
const HEIGHT = 630;

const HEADLINE = ['One schema. Access rules.', 'An API agents can use.'];
const SUBTITLE = 'REST endpoints, an OpenAPI spec and a typed SDK from d.table() and rules.*';

async function loadGoogleFont(family: string, weight: number): Promise<ArrayBuffer> {
  const params = new URLSearchParams({ family: `${family}:wght@${weight}` });
  // A crawler User-Agent makes Google Fonts return TTF, which Satori supports.
  const css = await fetch(`https://fonts.googleapis.com/css2?${params}`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' },
  }).then((r) => r.text());
  const url = css.match(/src:\s*url\(([^)]+)\)/)?.[1];
  if (!url) throw new Error(`Could not extract font URL for ${family}:${weight}`);
  return fetch(url).then((r) => r.arrayBuffer());
}

interface Node {
  type: string;
  props: { style?: Record<string, unknown>; children?: unknown; [key: string]: unknown };
}

function h(type: string, style: Record<string, unknown>, children?: unknown, extra = {}): Node {
  return { type, props: { style, children, ...extra } };
}

const logoSvg = `<svg viewBox="0 0 262 232" fill="none" xmlns="http://www.w3.org/2000/svg">
  <path d="M137.986 232L117 203L185.467 113.67L155.731 66H262L137.986 232Z" fill="white"/>
  <path d="M110.277 66H16L96.5 174.5L141.365 113.67L110.277 66Z" fill="white"/>
</svg>`;

function card(): Node {
  const headline = (text: string, color: string, marginBottom = '0px') =>
    h(
      'div',
      {
        fontFamily: 'DM Serif Display',
        fontSize: '68px',
        color,
        lineHeight: 1.1,
        letterSpacing: '-0.025em',
        marginBottom,
      },
      text,
    );

  return h(
    'div',
    {
      width: '100%',
      height: '100%',
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'center',
      alignItems: 'flex-start',
      padding: '80px',
      backgroundColor: '#111110',
      position: 'relative',
      overflow: 'hidden',
    },
    [
      h('div', {
        position: 'absolute',
        top: '50%',
        right: '-100px',
        width: '600px',
        height: '600px',
        borderRadius: '50%',
        background: 'radial-gradient(circle, rgba(200,69,27,0.08) 0%, transparent 70%)',
      }),
      h('img', { marginBottom: '40px' }, undefined, {
        src: `data:image/svg+xml,${encodeURIComponent(logoSvg)}`,
        width: 70,
        height: 62,
      }),
      headline(HEADLINE[0] ?? '', '#E8E4DC'),
      headline(HEADLINE[1] ?? '', '#6B6560', '28px'),
      h(
        'div',
        {
          fontFamily: 'DM Sans',
          fontSize: '24px',
          color: '#9C9690',
          lineHeight: 1.5,
          maxWidth: '1040px',
        },
        SUBTITLE,
      ),
      h(
        'div',
        {
          position: 'absolute',
          bottom: '60px',
          left: '80px',
          right: '80px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        },
        [
          h('div', { display: 'flex', alignItems: 'center', gap: '10px' }, [
            h('div', {
              width: '10px',
              height: '10px',
              borderRadius: '50%',
              backgroundColor: '#C8451B',
            }),
            h(
              'span',
              { fontFamily: 'JetBrains Mono', fontSize: '18px', color: '#6B6560' },
              'Backend framework · MCP coming',
            ),
          ]),
          h(
            'span',
            { fontFamily: 'JetBrains Mono', fontSize: '20px', color: '#4A4540' },
            'vertz.dev',
          ),
        ],
      ),
    ],
  );
}

async function main() {
  const [serif, sans, mono] = await Promise.all([
    loadGoogleFont('DM Serif Display', 400),
    loadGoogleFont('DM Sans', 400),
    loadGoogleFont('JetBrains Mono', 400),
  ]);

  const svg = await satori(card() as Parameters<typeof satori>[0], {
    width: WIDTH,
    height: HEIGHT,
    fonts: [
      { name: 'DM Serif Display', data: serif, weight: 400, style: 'normal' },
      { name: 'DM Sans', data: sans, weight: 400, style: 'normal' },
      { name: 'JetBrains Mono', data: mono, weight: 400, style: 'normal' },
    ],
  });

  const png = new Resvg(svg, { fitTo: { mode: 'width', value: WIDTH } }).render().asPng();
  const outPath = fileURLToPath(new URL('../public/og.png', import.meta.url));
  writeFileSync(outPath, png);
  console.log(`Generated public/og.png (${(png.byteLength / 1024).toFixed(1)} KB)`);
}

main().catch((err: unknown) => {
  console.error('Failed to generate the OG image:', err);
  process.exit(1);
});
