/**
 * The picture work Hey Appu's frames need (`core/services/heyAppu/frames.ts` `FrameImages`), on Electron's nativeImage:
 * a region of a frame's JPEG, scaled for `inspect` or as is for `copy`, as a JPEG again.
 */
import { nativeImage } from 'electron';
import type { FrameImages } from '../core/services/heyAppu/frames';

export const heyAppuFrameImages: FrameImages = {
  async crop(jpeg, rect, size) {
    const image = nativeImage.createFromBuffer(Buffer.from(jpeg));
    if (image.isEmpty()) return null;
    const cut = image.crop({ x: rect.x, y: rect.y, width: rect.w, height: rect.h });
    if (cut.isEmpty()) return null;
    const out = size.width === rect.w && size.height === rect.h ? cut : cut.resize({ width: size.width, height: size.height, quality: 'best' });
    return new Uint8Array(out.toJPEG(85));
  },
};
