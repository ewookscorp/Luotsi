/**
 * Picture characters' images (protocol characters.ts `photo`): fetched from the computer once each
 * (`characters.photo`, a JPEG data: URL) and kept for the window's life, shared by every avatar showing it. A picture
 * never changes (a new one is a new character), so its id is its key.
 */
import { useEffect, useState } from 'react';
import { rpc } from './gateway';

const images = new Map<string, string>();
const loading = new Map<string, Promise<string | undefined>>();

function load(id: string): Promise<string | undefined> {
  let p = loading.get(id);
  if (!p) {
    p = rpc('characters.photo', { id }).then((r) => { images.set(id, r.image); return r.image; }, () => { loading.delete(id); return undefined; });
    loading.set(id, p);
  }
  return p;
}

/** A picture just saved here: shown at once, with no trip to the computer. */
export function rememberCharacterPhoto(id: string, image: string): void {
  images.set(id, image);
  loading.set(id, Promise.resolve(image));
}

/** The picture's data: URL once it is here (undefined while it loads, for no id, or when it can't be had). */
export function useCharacterPhoto(id: string | undefined): string | undefined {
  const [image, setImage] = useState(() => (id ? images.get(id) : undefined));
  useEffect(() => {
    if (!id) { setImage(undefined); return; }
    const have = images.get(id);
    if (have) { setImage(have); return; }
    let live = true;
    void load(id).then((v) => { if (live) setImage(v); });
    return () => { live = false; };
  }, [id]);
  return id ? image ?? images.get(id) : undefined;
}
