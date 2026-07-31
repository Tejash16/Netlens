// Renders the Netlens SVG sources to the raster assets the README, the web app
// and Windows need. Run inside a throwaway container so nothing is installed on
// the host:
//
//   docker run --rm -v "${PWD}/brand:/b" -w /b node:20-bookworm-slim sh -c "\
//     apt-get update && apt-get install -y fontconfig fonts-inter fonts-dejavu-core && \
//     npm i --no-fund --no-audit sharp png-to-ico && node render.mjs"
//
// The font packages are not optional: the slim image ships no fonts at all, and
// librsvg renders every glyph in the wordmark as a tofu box without them.
import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import pngToIco from 'png-to-ico';

const mark = await readFile('netlens.svg');
const wordmark = await readFile('netlens-wordmark.svg');

// Square app mark, used by the dashboard and as the icon source.
await sharp(mark, { density: 384 }).resize(512, 512).png().toFile('netlens-mark.png');

// README banner. Transparent background so it works on light and dark GitHub.
await sharp(wordmark, { density: 384 }).resize(1040, 260).png().toFile('netlens-logo.png');

// Favicon for apps/web (Next.js serves app/icon.png automatically).
await sharp(mark, { density: 384 }).resize(256, 256).png().toFile('netlens-icon-256.png');

// Windows .ico needs several square sizes packed together.
const sizes = [16, 32, 48, 64, 128, 256];
const frames = await Promise.all(
  sizes.map((s) => sharp(mark, { density: 384 }).resize(s, s).png().toBuffer()),
);
await writeFile('netlens.ico', await pngToIco(frames));

console.log('rendered: netlens-mark.png, netlens-logo.png, netlens-icon-256.png, netlens.ico');
