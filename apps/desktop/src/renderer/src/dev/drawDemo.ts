/**
 * Dev-only: scenes for the draw layer (`?view=draw&drawdemo=<scene>`), played through the mock gateway's
 * `heyAppu.draw` events as a session would send them, so the page can be seen and rendered without a session.
 * Scenes: `shapes`, `steps`, `answer`, `ink`, `refused` (only the drawings that pass show; the page logs the rest).
 */
import type { HeyAppuDrawing } from '@appubot/protocol';
import { initGateway } from '../lib/gateway';
import type { MockGateway } from './MockGateway';

type Scene = HeyAppuDrawing[];

const wave = Array.from({ length: 12 }, (_, i) => ({ x: 980 + i * 24, y: 640 + Math.round(Math.sin(i / 1.6) * 26) }));

const SCENES: Record<string, Scene> = {
  shapes: [
    { shape: 'box', at: { x: 120, y: 150, w: 300, h: 64 }, label: 'Search' },
    { shape: 'ellipse', at: { x: 520, y: 140, w: 240, h: 90 } },
    { shape: 'circle', at: { x: 960, y: 185, r: 56 }, label: 'Profile' },
    { shape: 'line', from: { x: 120, y: 360 }, to: { x: 460, y: 360 } },
    { shape: 'arrow', at: { from: { x: 560, y: 470 }, to: { x: 860, y: 330 } }, label: 'Drag here' },
    { shape: 'arrow', at: { from: { x: 1040, y: 460 }, to: { x: 1260, y: 340 } }, options: { straight: true } },
    { shape: 'stroke', points: wave, options: { color: '#3b82f6' } },
    { shape: 'text', at: { x: 120, y: 560 }, text: 'Saved' },
  ],
  steps: [
    { shape: 'step', n: 1, at: { x: 200, y: 220 }, label: 'Open Settings' },
    { shape: 'arrow', at: { from: { x: 230, y: 262 }, to: { x: 520, y: 420 } } },
    { shape: 'step', n: 2, at: { x: 560, y: 440 }, label: 'Privacy' },
    { shape: 'arrow', at: { from: { x: 590, y: 482 }, to: { x: 800, y: 612 } } },
    { shape: 'step', n: 3, at: { x: 840, y: 630 }, label: 'Turn on' },
    { shape: 'box', at: { x: 1000, y: 596, w: 152, h: 68 } },
  ],
  answer: [
    { shape: 'box', at: { x: 140, y: 180, w: 360, h: 120 }, label: 'Storage' },
    {
      shape: 'answer',
      at: { x: 820, y: 120 },
      text: '## Free up space\n\n1. Open **Storage** in Settings.\n2. Empty the *Downloads* folder.\n3. Turn on **Optimise storage**.\n\nSee what takes the most:\n\n```sh\ndu -sh ~/Library/Caches/*\n```\n\nMore at https://support.example.com/storage',
    },
    { shape: 'card', at: { x: 140, y: 420 }, text: 'Your Downloads folder holds 18 GB. Most of it is old installers.' },
  ],
  ink: [
    { shape: 'marker', from: { x: 160, y: 260 }, moves: [{ x: 120, y: -2 }, { x: 140, y: 3 }, { x: 160, y: -1 }], options: { color: '#facc15', speed: 600 } },
    { shape: 'pen', from: { x: 160, y: 300 }, moves: [{ x: 60, y: 6 }, { x: 80, y: -4 }, { x: 90, y: 5 }, { x: 80, y: -3 }, { x: 110, y: 2 }], options: { speed: 900 } },
    { shape: 'pen', from: { x: 760, y: 420 }, moves: [{ x: 26, y: 30 }, { x: 70, y: -80 }], options: { width: 5, speed: 500 } },
    { shape: 'pen', from: { x: 1000, y: 360 }, moves: [{ x: 70, y: -40 }, { x: 90, y: 10 }, { x: 40, y: 70 }, { x: -60, y: 50 }, { x: -110, y: 0 }, { x: -50, y: -60 }, { x: 30, y: -40 }], options: { color: '#ef4444', speed: 800 } },
    { shape: 'label', at: { x: 1080, y: 500 }, text: 'This one' },
  ],
  refused: [
    { shape: 'label', at: { x: 320, y: 200 }, text: 'Open Settings' },
    { shape: 'label', at: { x: 320, y: 300 }, text: 'Enter your password' },
    { shape: 'label', at: { x: 320, y: 400 }, text: '\uF8FF Menu' },
    { shape: 'box', at: { x: 700, y: 160, w: 260, h: 80 }, options: { color: '#ff000020' } },
    { shape: 'card', at: { x: 700, y: 300 }, text: 'Saisissez votre mot de passe' },
    { shape: 'card', at: { x: 700, y: 420 }, text: 'The guide is at https://appu.bot/docs/hey-appu' },
    { shape: 'box', at: { el: 7 } },
  ],
};

export const DRAW_DEMO_SCENES = Object.keys(SCENES);

/** Plays a scene a drawing at a time, as a session draws them. */
export function playDrawDemo(scene: string, displayId: number): void {
  const drawings = SCENES[scene];
  if (!drawings) return;
  void initGateway().then((g) => {
    const mock = g as MockGateway;
    drawings.forEach((drawing, i) => mock.emit('heyAppu.draw', { op: 'add', id: `demo_${scene}_${i}`, drawing, displayId, runId: `demo_${scene}` }, 150 + i * 140));
  });
}
