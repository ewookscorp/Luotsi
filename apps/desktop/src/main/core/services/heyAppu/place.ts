import type { HeyAppuDrawing, HeyAppuElement, HeyAppuFrameMeta, HeyAppuPoint, HeyAppuRect } from '@appubot/protocol';

/**
 * A drawing as the model wrote it (frame pixels, or `el` for a row of the turn's table) placed on the screen in points,
 * as the draw layer takes it. An element is read from the table and its frame used; a drawing on an element that
 * isn't in the table can't be placed (undefined).
 */
export function placeDrawing(drawing: HeyAppuDrawing, meta: Pick<HeyAppuFrameMeta, 'origin' | 'scale'>, row: (n: number) => HeyAppuElement | undefined): HeyAppuDrawing | undefined {
  const pt = (p: { x: number; y: number }): HeyAppuPoint => ({ x: Math.round(meta.origin.x + p.x * meta.scale), y: Math.round(meta.origin.y + p.y * meta.scale) });
  const len = (n: number): number => Math.max(1, Math.round(n * meta.scale));
  const rect = (r: HeyAppuRect): HeyAppuRect => ({ ...pt(r), w: len(r.w), h: len(r.h) });
  const el = (at: unknown): HeyAppuElement | null | undefined => (at && typeof at === 'object' && 'el' in at ? row((at as { el: number }).el) ?? null : undefined);
  const centre = (e: HeyAppuElement): HeyAppuPoint => pt({ x: e.x + e.w / 2, y: e.y + e.h / 2 });
  const box = (e: HeyAppuElement): HeyAppuRect => rect({ x: e.x, y: e.y, w: e.w, h: e.h });
  const at = (a: { el: number } | HeyAppuPoint): HeyAppuPoint | undefined => {
    const e = el(a);
    return e === undefined ? pt(a as HeyAppuPoint) : e ? centre(e) : undefined;
  };
  switch (drawing.shape) {
    case 'box': case 'ellipse': {
      const e = el(drawing.at);
      if (e === null) return undefined;
      return { ...drawing, at: e ? box(e) : rect(drawing.at as HeyAppuRect) };
    }
    case 'circle': {
      const e = el(drawing.at);
      if (e === null) return undefined;
      if (e) return { ...drawing, at: { ...centre(e), r: len(Math.max(e.w, e.h) / 2 + 6) } };
      const c = drawing.at as HeyAppuPoint & { r: number };
      return { ...drawing, at: { ...pt(c), r: len(c.r) } };
    }
    case 'arrow': {
      const e = el(drawing.at);
      if (e === null) return undefined;
      if (e) {
        const to = pt({ x: e.x, y: e.y + e.h / 2 });
        return { ...drawing, at: { from: { x: to.x - 80, y: to.y - 60 }, to } };
      }
      const a = drawing.at as { from: HeyAppuPoint; to: HeyAppuPoint };
      return { ...drawing, at: { from: pt(a.from), to: pt(a.to) } };
    }
    case 'step': case 'label': case 'card': {
      const p = at(drawing.at);
      return p ? { ...drawing, at: p } : undefined;
    }
    case 'answer': {
      if (!drawing.at) return drawing;
      const p = at(drawing.at);
      return p ? { ...drawing, at: p } : undefined;
    }
    case 'line': return { ...drawing, from: pt(drawing.from), to: pt(drawing.to) };
    case 'text': return { ...drawing, at: pt(drawing.at) };
    case 'stroke': return { ...drawing, points: drawing.points.map(pt) };
    case 'pen': case 'marker': return { ...drawing, from: pt(drawing.from), moves: drawing.moves.map((m) => ({ x: Math.round(m.x * meta.scale), y: Math.round(m.y * meta.scale) })) };
    case 'erase': return drawing.rect ? { ...drawing, rect: rect(drawing.rect) } : drawing;
    case 'clear': return drawing;
  }
}

/** A rect in frame pixels placed on the screen in points. */
export function placeRect(r: HeyAppuRect, meta: Pick<HeyAppuFrameMeta, 'origin' | 'scale'>): HeyAppuRect {
  return { x: Math.round(meta.origin.x + r.x * meta.scale), y: Math.round(meta.origin.y + r.y * meta.scale), w: Math.max(1, Math.round(r.w * meta.scale)), h: Math.max(1, Math.round(r.h * meta.scale)) };
}
