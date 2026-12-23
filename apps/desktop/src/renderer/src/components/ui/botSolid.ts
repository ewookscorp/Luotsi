/* Modified for Luotsi on 2026-12-21: replaced upstream robot artwork with an original compass. */
import type { BotAvatarLook, BotFaceNodes, BotFacePose, BotFinish } from '@appubot/chat-core';
const attr = (v: string) => v.replace(/[&"<>']/g, (c) => '&#' + c.charCodeAt(0) + ';');
export function botSolidHtml(o: { look: BotAvatarLook; middle: number; id: string; pose?: BotFacePose; photo?: string; finish?: BotFinish }): string {
  const color = attr(o.look.fill[1]);
  const image = o.photo ? '<img src="' + attr(o.photo) + '" alt="" draggable="false" style="width:100%;height:100%;object-fit:cover;border-radius:50%">' :
    '<svg class="ab-bot-skin" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="44" fill="' + color + '"/><circle cx="50" cy="50" r="30" fill="none" stroke="white" stroke-width="2.5" opacity=".5"/><path d="M71 25 57 57 25 71 39 39Z" fill="white"/><path d="m71 25-14 32-18-18Z" fill="#102b3f" opacity=".65"/><circle cx="48" cy="48" r="3" fill="white"/></svg>';
  return '<span class="ab-bot-fill"><span class="ab-bot-body"><span class="ab-bot-shape">' + image + '</span></span></span>';
}

/** Compass avatars have no robot-face animation nodes. */
export function faceNodes(_root: ParentNode): BotFaceNodes | null { return null; }
