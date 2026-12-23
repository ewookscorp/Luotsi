#!/usr/bin/env node
/**
 * The app icon, "Appu": the whole tile is the bot's body, drawn as the bots' avatars are (chat-core botAvatar.ts): the
 * orange in three tones down the tile (the lit top, the colour, the deeper foot), a soft light on its upper part, and two
 * tall white pill eyes (the system's glass on macOS 26+, which also lights the tile's own edge). On the Mac it is an Icon Composer bundle
 * (`resources/AppuBot.icon`: the body is a picture layer over a fill of its own tones, one picture for Default and a
 * near-black one for Dark; the eyes are a layer of their own), which macOS 26+ draws in every appearance: Default, Dark, and
 * Clear and Tinted (light/dark), where the body's picture is hidden and the eyes stay on the system's own tile. The
 * flat `resources/icon.svg` (the installers' art) is the same drawing without the blur. Run it again after changing the
 * drawing: `node scripts/make-icon.mjs` (`--preview <dir>` renders each appearance with ictool). Needs Xcode 26+
 * (Icon Composer). The menu bar glyph (src/main/electron/trayGlyph.ts) shares this geometry: change them together.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

// /usr/bin/ictool is only actool's shim; the renderer is Icon Composer's own
const ICTOOL = ['/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool'].find(existsSync) ?? 'ictool';
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', 'resources');
const S = 1024;
const f = (n) => Math.round(n * 10) / 10;
// ictool writes Display P3 PNGs; Windows, Linux and the web may ignore the profile, so the PNGs we ship are sRGB
const SRGB = '/System/Library/ColorSync/Profiles/sRGB Profile.icc';
const toSrgb = (file) => execFileSync('sips', ['--matchTo', SRGB, file, '--out', file], { stdio: 'ignore' });
/** one appearance of the bundle, drawn by Icon Composer's renderer at `size` px, edge to edge, in sRGB */
const exportRendition = (bundle, rendition, size, file, scale = 1) => {
  execFileSync(ICTOOL, [bundle, '--export-image', '--output-file', file, '--platform', 'macOS', '--rendition', rendition, '--width', String(size), '--height', String(size), '--scale', String(scale), ...(rendition.startsWith('Tinted') ? ['--tint-color', '0.08', '--tint-strength', '0.8'] : [])], { stdio: 'inherit' });
  toSrgb(file);
};

// Geometry in tile units: 1024 = the tile edge to edge (Icon Composer's canvas; the flat SVG puts it on macOS's 824px
// grid). The eyes are the avatars' (chat-core BOT_FACE: tall pills, close together), sized for a body the tile's width.
const EYE = { w: 108, h: 248, dx: 118, cy: 503 };
const WHITE = '#FFFFFF';
// the body's tones (chat-core botTones of the palette's orange, #F28327): top, the colour 42% of the way down, foot
const BODY = ['#F6AD70', '#F28327', '#ED5507'];
// Dark: a near-black body, as the system's own icons turn in dark mode, under the same white eyes
const BODY_DARK = ['#2E2E30', '#1F1F21', '#121213'];
const MID = 0.42;
// the light on the body's upper part: where it is (of the tile), how far it reaches, how strong at its middle
const GLOSS = { cx: 0.46, cy: 0.2, rx: 0.4, ry: 0.26, opacity: 0.34 };

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const svg = (body, defs = '', box = `0 0 ${S} ${S}`) => `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="${box}">${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>\n`;
const eyesEl = (ink) => [-1, 1].map((side) => `<rect x="${f(S / 2 + side * EYE.dx - EYE.w / 2)}" y="${f(EYE.cy - EYE.h / 2)}" width="${EYE.w}" height="${EYE.h}" rx="${EYE.w / 2}" fill="${ink}"/>`).join('');
const srgb = (h) => `srgb:${hex(h).map((v) => v.toFixed(5)).join(',')},1.00000`;

/** macOS's tile as a superellipse (n = 5) `half` px from its middle to its edge, centred on the 1024 grid */
function tilePath(half) {
  const sp = (c) => Math.sign(c) * Math.abs(c) ** (2 / 5);
  const pts = [];
  for (let i = 0; i < 360; i++) {
    const t = (i / 360) * 2 * Math.PI;
    pts.push(`${i ? 'L' : 'M'}${f(512 + half * sp(Math.cos(t)))} ${f(512 + half * sp(Math.sin(t)))}`);
  }
  return `${pts.join('')}Z`;
}

/* ---------- the body as a picture: its tones and the light on it ---------- */
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
/** An 8-bit RGB PNG from `size`×`size` pixels (3 bytes each). */
function png(size, rgb) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) rgb.copy(raw, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
/** The body filling the canvas, in `tones`; `lit`: how much of the light it takes (Dark takes less). */
function bodyPicture(tones, lit) {
  const [top, mid, foot] = tones.map(hex);
  const rgb = Buffer.alloc(S * S * 3);
  const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  for (let py = 0; py < S; py++) for (let px = 0; px < S; px++) {
    const x = (px + 0.5) / S;
    const y = (py + 0.5) / S;
    const t = y < MID ? y / MID : (y - MID) / (1 - MID);
    const [a, b] = y < MID ? [top, mid] : [mid, foot];
    const gloss = Math.exp(-(((x - GLOSS.cx) / GLOSS.rx) ** 2 + ((y - GLOSS.cy) / GLOSS.ry) ** 2) * 1.6) * GLOSS.opacity * lit.gloss;
    const dither = (bayer[(py & 3) * 4 + (px & 3)] + 0.5) / 16 - 0.5;
    for (let c = 0; c < 3; c++) {
      let v = a[c] + (b[c] - a[c]) * t;
      v += (1 - v) * gloss;
      rgb[(py * S + px) * 3 + c] = Math.max(0, Math.min(255, Math.round(v * 255 + dither)));
    }
  }
  return png(S, rgb);
}

/* ---------- Icon Composer bundle ---------- */
const bundle = join(root, 'AppuBot.icon');
rmSync(bundle, { recursive: true, force: true });
mkdirSync(join(bundle, 'Assets'), { recursive: true });
writeFileSync(join(bundle, 'Assets', 'body.png'), bodyPicture(BODY, { gloss: 1 }));
writeFileSync(join(bundle, 'Assets', 'body-dark.png'), bodyPicture(BODY_DARK, { gloss: 0.25 }));
writeFileSync(join(bundle, 'Assets', 'eyes.svg'), svg(eyesEl(WHITE)));
const fillOf = ([top, , foot]) => ({ 'linear-gradient': [srgb(top), srgb(foot)], orientation: { start: { x: 0.5, y: 0 }, stop: { x: 0.5, y: 1 } } });
const flat = { shadow: { kind: 'none', opacity: 0 }, translucency: { enabled: false, value: 0.5 }, specular: false };
// the eyes are the system's glass, lit along their edges and lifted off the body by a soft shadow
const EYES = { name: 'Eyes', layers: [{ name: 'eyes', 'image-name': 'eyes.svg', glass: true }], shadow: { kind: 'neutral', opacity: 0.5 }, translucency: { enabled: true, value: 0.1 }, specular: true };
const icon = {
  // under the body's picture, its own tones; Clear and Tinted take the fill away and draw the system's tile
  'fill-specializations': [
    { value: fillOf(BODY) },
    { appearance: 'dark', value: fillOf(BODY_DARK) },
  ],
  // front to back: the eyes; the body, one picture per appearance, out of the way where the Mac tints the icon itself
  groups: [
    EYES,
    {
      name: 'Body',
      layers: [
        { name: 'body', 'image-name': 'body.png', glass: false, 'hidden-specializations': [{ appearance: 'dark', value: true }, { appearance: 'tinted', value: true }] },
        { name: 'body-dark', 'image-name': 'body-dark.png', glass: false, 'hidden-specializations': [{ value: true }, { appearance: 'dark', value: false }, { appearance: 'tinted', value: true }] },
      ],
      ...flat,
    },
  ],
  'supported-platforms': { squares: ['macOS'] },
};
writeFileSync(join(bundle, 'icon.json'), `${JSON.stringify(icon, null, 2)}\n`);

/* ---------- flat SVG (the installers' art): the same drawing on the 824px macOS tile ---------- */
const k = 824 / S;
const stop = (at, color, opacity) => `<stop offset="${at}" stop-color="${color}"${opacity === undefined ? '' : ` stop-opacity="${opacity}"`}/>`;
writeFileSync(join(root, 'icon.svg'), svg(
  `<use href="#edge" transform="translate(100 100) scale(${k})" fill="url(#tile)"/>`
  + `<g transform="translate(100 100) scale(${k})">`
  + `<g clip-path="url(#body)">`
  + `<ellipse cx="${f(GLOSS.cx * S)}" cy="${f(GLOSS.cy * S)}" rx="${f(GLOSS.rx * S * 1.5)}" ry="${f(GLOSS.ry * S * 1.5)}" fill="url(#light)"/></g>`
  + `${eyesEl(WHITE)}</g>`,
  `<linearGradient id="tile" x1="0" y1="0" x2="0" y2="1">${stop(0, BODY[0])}${stop(MID, BODY[1])}${stop(1, BODY[2])}</linearGradient>`
  + `<radialGradient id="light">${[0, 0.2, 0.4, 0.6, 0.8, 1].map((r) => stop(r, '#fff', +(GLOSS.opacity * Math.exp(-1.6 * (1.5 * r) ** 2)).toFixed(3))).join('')}</radialGradient>`
  + `<path id="edge" d="${tilePath(512)}"/><clipPath id="body"><use href="#edge"/></clipPath>`,
));

/* ---------- previews: every appearance, through Icon Composer's renderer ---------- */
const at = process.argv.indexOf('--preview');
if (at > 0) {
  const out = process.argv[at + 1];
  mkdirSync(out, { recursive: true });
  for (const r of ['Default', 'Dark', 'ClearLight', 'ClearDark', 'TintedLight', 'TintedDark']) {
    for (const size of [1024, 128, 32, 16]) exportRendition(bundle, r, size, join(out, `${r}-${size}.png`));
  }
}
// icon.png: the Default rendition at full size, edge to edge (Windows/Linux window icon, the fallback icns)
exportRendition(bundle, 'Default', 1024, join(root, 'icon.png'));
// the app's own copy (About, onboarding, the connection screen): small, at 2x for a 128px mark
const appCopy = join(root, '..', 'src', 'renderer', 'src', 'assets', 'app-icon.png');
mkdirSync(dirname(appCopy), { recursive: true });
exportRendition(bundle, 'Default', 128, appCopy, 2);
// The Mac app's icon, compiled as electron-builder would (its macosIconComposer), so packaging needs no actool: the
// asset catalog (Assets.car, app icon "Icon") and the icns older macOS shows. actool needs Xcode 26+ on macOS 26+.
const compiled = join(root, 'compiled-icon');
const work = join(tmpdir(), `appubot-icon-${process.pid}`);
rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, 'out'), { recursive: true });
cpSync(bundle, join(work, 'Icon.icon'), { recursive: true });
execFileSync('xcrun', [
  'actool', join(work, 'Icon.icon'), '--compile', join(work, 'out'), '--output-format', 'human-readable-text', '--notices', '--warnings',
  '--output-partial-info-plist', join(work, 'out', 'info.plist'), '--app-icon', 'Icon', '--include-all-app-icons',
  '--accent-color', 'AccentColor', '--enable-on-demand-resources', 'NO', '--development-region', 'en', '--target-device', 'mac',
  '--minimum-deployment-target', '26.0', '--platform', 'macosx',
], { stdio: 'ignore' });
mkdirSync(compiled, { recursive: true });
for (const file of ['Assets.car', 'Icon.icns']) cpSync(join(work, 'out', file), join(compiled, file));
// dock-icon.png and dock-icon-dark.png: the Dock pictures the app draws itself (electron/appIcon.ts: a dev run's, and the
// dark one on macOS before 26), the Default and Dark renditions on macOS's icon grid (the 824px tile centred in 1024px
// with a transparent margin and the Dock's shadow, like every app in the Dock; icon.png fills the whole canvas).
execFileSync('swift', [join(here, 'pad-icon.swift'), join(root, 'icon.png'), join(root, 'dock-icon.png'), '--shadow'], { stdio: 'inherit' });
const darkFull = join(work, 'dark.png');
exportRendition(bundle, 'Dark', 1024, darkFull);
execFileSync('swift', [join(here, 'pad-icon.swift'), darkFull, join(root, 'dock-icon-dark.png'), '--shadow'], { stdio: 'inherit' });
rmSync(work, { recursive: true, force: true });
console.log('wrote', bundle, 'icon.svg, icon.png, dock-icon.png, dock-icon-dark.png, the app copy and compiled-icon/');
