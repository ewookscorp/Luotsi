/**
 * The agent cursor's overlay page (shown by electron/agentCursor.ts; no `electron` import here, so a harness can build
 * it under plain Node). A small pointer in the bot's colours lands exactly on the target (its tip is the hotspot);
 * the bot's own avatar (the app's solid, botSolid.ts, moved by the app's botAvatar.css) rides beside it and reacts.
 * `window.__cursor` is driven through executeJavaScript, in page coordinates (0,0 = the display's top-left).
 *
 * Layers, outside in. Cursor reactions sit on wrappers of their own (or another CSS property), so they never fight
 * the avatar's mood loops for the same transform:
 *   #w                display → window offset (macOS may shift the overlay)
 *   #pal              the avatar's position: the pointer's glide, LAG ms behind              transform
 *    #side            which side of the tip it rides (flips near the right/bottom edge);     transform (transition);
 *                     stepping aside so the pointer never passes over its face               translate
 *     #pop            appear / hide                                                          transform, opacity
 *      #lean          tilt into travel and settle; scroll nudges; keystroke bounces          rotate, translate
 *       #squash       click squash (ab-bot-boing); grab lean-back; nod                       animation, rotate, scale, translate
 *        .ab-bot[data-mood] > .ab-bot-stage > .ab-bot-fill > … > the svg's face              botAvatar.css + BOT_MOTION_CSS (body loops)
 *         .cb-gaze    where the eyes look; squint, blink, widen (both eyes)                  translate, scale
 *          .ab-bot-look > each .ab-bot-eye and .ab-bot-smile                                  botSolid.ts (drawn facing you)
 *   #cur              the pointer's position (tip at 0,0), gliding on a curve; ripples       transform
 *    #tip             appear / hide around the tip; press and hold                            transform, opacity; scale
 *     #ha            Hey Appu's states around the tip (data-ha on #w): voice rings, thinking dots, the waiting ring,  transform, opacity
 *                    the paused badge, the error shake and the done burst
 *   #ghost           the preview flight's mark where a step will land while it is checked                   transform, opacity
 * Reduce motion: no loops, wobble, squash or tilt; the glide (it carries information), the ripples and fades stay.
 * Hey Appu's glides jump instead (its controller passes 0 ms), and its states hold still.
 */
import type { BotAccessory } from '@appubot/protocol';
import { BOT_MOTION, botAvatarLook, botPointerInk, characterKey, type BotFigure } from '@appubot/chat-core';
import { BOT_MOTION_CSS, BOT_MOTION_VARS, botVariety } from '../../renderer/src/components/ui/botAvatarMotion';
import { botSolidHtml } from '../../renderer/src/components/ui/botSolid';

/** The avatar's size (px) and how far beside the tip it rides. */
const SIZE = 30;
const SIDE = { x: 16, y: 18, flip: -SIZE - 8 };
/** Closer than this to the display's right/bottom edge (px), the avatar rides on the other side. */
const EDGE = 70;
/** The avatar trails the pointer's glide by this much (ms). */
const LAG = 70;
/** The arrow's middle (from its tip), how near it the avatar's centre may pass before it steps aside, and how fast
 *  (px/ms) the step may change once under way. */
const DODGE = { x: 7, y: 11, r: SIZE / 2 + 7, slew: 0.15 };

/** The avatar's markup: the app's (botSolid.ts) on a stage scaled to SIZE, its eyes wrapped in a .cb-gaze for the
 *  cursor's own looks and blinks. A picture character is its photo, round. No chief's badge: only the sidebar wears it. */
function avatarHtml(figure: BotFigure, color: string, photo?: string, accessory?: BotAccessory | null): string {
  const look = botAvatarLook(photo ? 'circle' : figure, color, photo ? null : accessory);
  const solid = botSolidHtml({ look, middle: photo ? 50 : look.middle, id: 'cb-face', photo })
    .replace(/<g class="ab-bot-look"([^>]*)>/, '<g class="cb-gaze"><g class="ab-bot-look"$1>')
    .replace('</g></g></svg>', '</g></g></g></svg>');
  return `<span class="ab-bot-stage" style="transform:scale(${SIZE / 100});transform-origin:0 0">${solid}</span>`;
}

/** What the page needs to draw a bot: its avatar's markup and motion variables, the pointer's gradient (the body's), edge and ripple. */
export interface CursorLook { key: string; fill: readonly [string, string, string]; edge: string; ripple: string; html: string; vars: Record<string, number> }

export function cursorLook(o: { figure: BotFigure; color: string; seed: number; photo?: string; accessory?: BotAccessory | null }): CursorLook {
  const l = botAvatarLook(o.figure, o.color);
  return {
    key: `${typeof o.figure === 'object' ? characterKey(o.figure) : o.figure} ${o.color} ${o.accessory ?? ''} ${o.seed}${o.photo ? ' photo' : ''}`, fill: l.fill, ...botPointerInk(o.color),
    html: avatarHtml(o.figure, o.color, o.photo, o.accessory), vars: botVariety(o.seed),
  };
}

/** How long a Hey Appu error or done shows before the cursor rests again (ms). */
export const HEY_APPU_RESET_MS = 4_000;
/** The voice rings follow the level up this fast and down this slow (ms). */
const LEVEL = { attack: 40, release: 180 };

/* The pointer: an arrow with its tip at (3, 2.3) of its box, so the box sits at (-3, -2) to put the tip on the point. */
const ARROW = 'M3 2.3v17.5c0 .7.8 1 1.3.5l4.3-4.2 2.9 6.6c.2.5.8.7 1.3.5l2.4-1.1c.5-.2.7-.8.5-1.3l-2.9-6.5h6.1c.7 0 1-.8.5-1.3L4.2 1.6C3.7 1.1 3 1.5 3 2.3z';

/** The whole page. `avatarCss` is botAvatar.css (the app's avatar rules), passed in so this stays plain TS; the motion's
 *  keyframes (BOT_MOTION_CSS) come with it. */
export function cursorPage(avatarCss: string): string {
  const vars = Object.entries(BOT_MOTION_VARS).map(([k, v]) => `${k}:${v}`).join(';');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
:root{${vars}}
${avatarCss}
${BOT_MOTION_CSS}
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;-webkit-user-select:none}
#w{position:absolute;left:0;top:0}
#cur,#pal{position:absolute;left:0;top:0;will-change:transform}
#tip{position:absolute;left:0;top:0;transform-origin:0 0}
#tip svg{position:absolute;left:-3px;top:-2px;overflow:visible;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}
#side{position:absolute;left:0;top:0;width:${SIZE}px;height:${SIZE}px;transform:translate(${SIDE.x}px,${SIDE.y}px);transition:transform .34s cubic-bezier(.23,1,.32,1)}
#pop,#lean,#squash,#bot{width:100%;height:100%;transform-origin:50% 100%}
#pop{transform-origin:50% 50%}
#bot{display:block;position:relative;filter:drop-shadow(0 2px 3px rgba(0,0,0,.3))}
#w:not(.on) :is(#tip,#pop){opacity:0}
#squash.boing{animation:ab-bot-boing var(--ab-boing) cubic-bezier(.3,.7,.4,1)}
.cb-gaze{transform-box:fill-box;transform-origin:center}
.r{position:absolute;left:-14px;top:-14px;width:28px;height:28px;border-radius:50%;border:2px solid var(--col);pointer-events:none}
#ha{position:absolute;left:0;top:0;pointer-events:none}
#ha>*{position:absolute;opacity:0;transition:opacity .16s cubic-bezier(.22,1,.36,1)}
.ha-ring{left:-15px;top:-15px;width:30px;height:30px;border-radius:50%;border:2px solid var(--col);box-sizing:border-box}
#lv{transition:opacity .16s,transform ${LEVEL.release}ms cubic-bezier(.22,1,.36,1)}
#lv.up{transition:opacity .16s,transform ${LEVEL.attack}ms linear}
#lv2{transform:scale(1.35);opacity:0;border-width:1.5px}
#dots{left:-16px;top:-16px;width:32px;height:32px}
#dots i{position:absolute;left:14px;top:-1px;width:4px;height:4px;border-radius:50%;background:var(--col)}
#dots i:nth-child(2){transform:rotate(120deg);transform-origin:2px 17px;opacity:.7}
#dots i:nth-child(3){transform:rotate(240deg);transform-origin:2px 17px;opacity:.45}
#wait{border-color:#ffb94a}
#pause{left:12px;top:-18px;width:16px;height:16px;border-radius:50%;background:#3a3a3c;box-shadow:0 1px 3px rgba(0,0,0,.35)}
#pause::before,#pause::after{content:'';position:absolute;top:4.5px;width:2px;height:7px;border-radius:1px;background:#f5f5f5}
#pause::before{left:5px}#pause::after{left:9px}
.ha-badge{left:12px;top:-18px;width:16px;height:16px;border-radius:50%;box-shadow:0 1px 3px rgba(0,0,0,.35);display:grid;place-items:center}
.ha-badge svg{width:10px;height:10px;fill:none;stroke:#fff;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
#okb{background:#00ba69}#errb{background:#e5484d}
#w[data-ha=done] #okb,#w[data-ha=error] #errb{opacity:1}
#burst{left:0;top:0}
#burst i{position:absolute;left:-2.5px;top:-2.5px;width:5px;height:5px;border-radius:50%;background:#00ba69}
#w[data-ha=listening] :is(#lv,#lv2){opacity:1}
#w[data-ha=listening] #lv2{opacity:.35}
#w[data-ha=thinking] #dots{opacity:1}
#w[data-ha=waiting] #wait{opacity:1}
#w[data-ha=paused] #pause{opacity:1}
#w[data-ha=paused] #tip{opacity:.55}
#w:not(.calm)[data-ha=thinking] #dots{animation:ha-spin 1.1s linear infinite}
#w:not(.calm)[data-ha=waiting] #wait{animation:ha-pulse 1.4s ease-in-out infinite}
@keyframes ha-spin{to{transform:rotate(360deg)}}
@keyframes ha-pulse{50%{transform:scale(1.18);opacity:.45}}
#ghost{position:absolute;left:0;top:0;opacity:0;pointer-events:none}
#ghost::before{content:'';position:absolute;left:-11px;top:-11px;width:22px;height:22px;border-radius:50%;border:2px dashed var(--col);box-sizing:border-box}
#ghost.on{opacity:.9}
.tr{position:absolute;left:-2.5px;top:-2.5px;width:5px;height:5px;border-radius:50%;background:var(--col);pointer-events:none}
</style></head><body><div id="w">
<div id="pal"><div id="side"><div id="pop"><div id="lean"><div id="squash"><div id="bot" class="ab-bot" data-mood="rest"></div></div></div></div></div></div>
<div id="ghost"></div>
<div id="cur"><div id="ha"><div id="lv2" class="ha-ring"></div><div id="lv" class="ha-ring"></div><div id="dots"><i></i><i></i><i></i></div><div id="wait" class="ha-ring"></div><div id="pause"></div><div id="okb" class="ha-badge"><svg viewBox="0 0 10 10"><path d="M2.2 5.3l1.9 1.9 3.7-4"/></svg></div><div id="errb" class="ha-badge"><svg viewBox="0 0 10 10"><path d="M5 2.4v3.2M5 7.6v.1"/></svg></div><div id="burst"></div></div><div id="tip"><svg width="24" height="26" viewBox="0 0 24 26"><defs><linearGradient id="cg" x1="0" y1="0" x2="0" y2="1"><stop id="g0" offset="0"/><stop id="g1" offset=".55"/><stop id="g2" offset="1"/></linearGradient></defs><path id="edge" d="${ARROW}" fill="url(#cg)" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg></div></div>
</div><script>
const $=(id)=>document.getElementById(id);
const w=$('w'),cur=$('cur'),tip=$('tip'),pal=$('pal'),side=$('side'),pop=$('pop'),lean=$('lean'),squash=$('squash'),bot=$('bot');
const M=${JSON.stringify(BOT_MOTION)},LAG=${LAG},EDGE=${EDGE},SIDE=${JSON.stringify(SIDE)},HALF=${SIZE / 2},DODGE=${JSON.stringify(DODGE)};
const calm=matchMedia('(prefers-reduced-motion: reduce)');
const soft='cubic-bezier(.45,0,.55,1)',Z='0px 0px';
let ox=0,oy=0,on=false,key='',flipX=false,gaze=null,ha='',lvAt=0,resetT=0;
const ghost=$('ghost'),lv=$('lv'),lv2=$('lv2'),burst=$('burst'),RESET=${HEY_APPU_RESET_MS};
if(calm.matches)w.classList.add('calm');calm.addEventListener('change',()=>w.classList.toggle('calm',calm.matches));
/* both eyes' .cb-gaze, moved as one: animate() returns something stop() can cancel; at() reads the first */
const both=(els)=>({at:(p)=>now(els[0],p,Z),animate:(f,o)=>{const a=els.map((e)=>e.animate(f,o));return{cancel(){for(const x of a)x.cancel()}}}});
/* running animations by owner: the glide (pointer, avatar, tilt, gaze), a held grab, the typing loop, the hide */
let glide=[],held=[],loop=[],outro=[];
const tr=(x,y)=>'translate('+x+'px,'+y+'px)',px=(x,y)=>x.toFixed(2)+'px '+y.toFixed(2)+'px',deg=(a)=>a.toFixed(2)+'deg';
const put=(el,x,y)=>{el.style.transform=tr(x,y)};
/* where an element really is now, mid-animation too */
const at=(el)=>{const m=new DOMMatrix(getComputedStyle(el).transform);return{x:m.e,y:m.f}};
const now=(el,p,d)=>{const v=getComputedStyle(el)[p];return v&&v!=='none'?v:d};
const stop=(list)=>{for(const a of list.splice(0))a.cancel()};
const ease=(t)=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;
const eased=(frames,e)=>frames.map((f)=>({easing:e,...f}));
/* the avatar rides below-right of the pointer, or on the other side near the display's right/bottom edge */
const ride=(x,y,jump)=>{flipX=x+ox>innerWidth-EDGE;const flipY=y+oy>innerHeight-EDGE,s={x:flipX?SIDE.flip:SIDE.x,y:flipY?SIDE.flip:SIDE.y};
  if(jump)side.style.transition='none';
  side.style.transform=tr(s.x,s.y);
  if(jump){void side.offsetWidth;side.style.transition=''}
  return s};
/* The avatar trails on the pointer's own path, so a glide toward the side it rides on would carry the pointer over
   its face (once as the pointer pulls away, again as the avatar catches up). Checked at each of the avatar's
   keyframes (where it is then, where the pointer is by then, where its side has slid to), it steps across the
   travel, to whichever side needs less: by the least that clears every check (a hull, so it holds while it trails
   far behind), only ever raised to slide no faster than DODGE.slew, and back in as it lands. */
const along=(pts,f)=>{f=Math.min(20,Math.max(0,f));const i=Math.min(19,Math.floor(f)),p=pts[i],q=pts[i+1];return{x:p.x+(q.x-p.x)*(f-i),y:p.y+(q.y-p.y)*(f-i)}};
const dodge=(pts,ms,ux,uy,s0,s1,d0)=>{const T=ms+LAG+120,t=(i)=>LAG+i/20*ms,R=DODGE.r;let best=null;
  for(const sg of [1,-1]){const n={x:-uy*sg,y:ux*sg},need=pts.map((q,i)=>{const p=along(pts,i+20*LAG/ms),f=Math.min(1,t(i)/340);
      const cx=q.x+s0.x+(s1.x-s0.x)*f+HALF-p.x-DODGE.x,cy=q.y+s0.y+(s1.y-s0.y)*f+HALF-p.y-DODGE.y,al=cx*ux+cy*uy;
      return al*al<R*R?Math.max(0,Math.sqrt(R*R-al*al)-cx*n.x-cy*n.y):0});
    const k=Math.max(...need);if(!best||k<best.k)best={k,need,n}}
  const {k,need,n}=best,top=(a,b)=>Math.max(...need.slice(a,b+1)),hull=need.map((_,i)=>Math.min(top(0,i),top(i,20)));
  if(k<2)return d0===Z?null:side.animate([{translate:d0},{translate:Z}],{duration:240,easing:soft});
  return side.animate([{translate:d0,easing:soft},...hull.map((_,i)=>{const m=Math.max(...hull.map((v,j)=>v-DODGE.slew*Math.abs(i-j)*ms/20));
    return{translate:px(n.x*m,n.y*m),offset:t(i)/T}}),{translate:Z}],{duration:T})};
const render=(l)=>{key=l.key;bot.innerHTML=l.html;const g=[...bot.querySelectorAll('.cb-gaze')];gaze=g.length?both(g):null;
  for(const [k,v] of Object.entries(l.vars))bot.style.setProperty(k,String(v));
  $('g0').setAttribute('stop-color',l.fill[0]);$('g1').setAttribute('stop-color',l.fill[1]);$('g2').setAttribute('stop-color',l.fill[2]);
  $('edge').setAttribute('stroke',l.edge);w.style.setProperty('--col',l.ripple)};
const ripple=(n,dashed)=>{for(let i=0;i<n;i++){const r=document.createElement('div');r.className='r';
  if(dashed)r.style.borderStyle='dashed';cur.appendChild(r);
  r.animate([{transform:'scale(.35)',opacity:.95},{transform:'scale(1.9)',opacity:0}],{duration:520,delay:i*130,easing:'cubic-bezier(.23,1,.32,1)',fill:'both'}).onfinish=()=>r.remove()}};
const press=(n)=>tip.animate(eased(n===2
  ?[{scale:'1'},{scale:'.78',offset:.2},{scale:'1',offset:.34},{scale:'.78',offset:.53},{scale:'1.06',offset:.76},{scale:'1'}]
  :[{scale:'1'},{scale:'.78',offset:.32},{scale:'1.06',offset:.66},{scale:'1'}],'ease-in-out'),{duration:n===2?400:280});
const boing=()=>{squash.classList.remove('boing');void squash.offsetWidth;squash.classList.add('boing')};
squash.addEventListener('animationend',(e)=>{if(e.target===squash)squash.classList.remove('boing')});
const eyes=(frames,ms)=>gaze.animate(eased(frames,'ease-in-out'),{duration:ms});
const glance=(x,y,ms)=>gaze.animate(eased([{translate:Z},{translate:px(x,y),offset:.2},{translate:px(x,y),offset:.75},{translate:Z}],soft),{duration:ms});
const nod=()=>squash.animate(eased([{translate:Z,scale:'1 1'},{translate:'0px 1.5px',scale:'1.03 .92',offset:.35},{translate:'0px -.4px',scale:'.99 1.02',offset:.7},{translate:Z,scale:'1 1'}],'ease-out'),{duration:320});
const blink=()=>eyes([{scale:'1 1'},{scale:'1 .12'},{scale:'1 1'}],M.blink);
/* pop in (scale up with a slight overshoot) / shrink away; a plain fade when motion is reduced */
const pops=(show)=>{const f=show
  ?[{opacity:0,transform:'scale(.6)'},{opacity:1,transform:'scale(1.08)',offset:.6},{opacity:1,transform:'scale(1)'}]
  :[{opacity:1,transform:'scale(1)'},{opacity:0,transform:'scale(.6)'}];
  return calm.matches?f.map(({transform,...k})=>k):f};
window.__cursor={
  origin(x,y){ox=x;oy=y;w.style.transform=tr(x,y)},
  /* a hidden cursor pops in at (sx,sy), the user's pointer; a showing one only changes its look */
  show(l,sx,sy){if(l.key!==key)render(l);bot.dataset.mood='rest';if(on)return;
    on=true;stop(outro);stop(glide);stop(held);stop(loop);delete bot.dataset.still;
    if(sx!==undefined){put(cur,sx,sy);put(pal,sx,sy);ride(sx,sy,true)}
    w.classList.add('on');
    tip.animate(pops(true),{duration:260,easing:'cubic-bezier(.2,.7,.3,1)'});
    pop.animate(pops(true),{duration:260,delay:50,easing:'cubic-bezier(.2,.7,.3,1)',fill:'backwards'})},
  /* glide on a curve from wherever the pointer is now (an interrupted glide goes on from there), the avatar LAG
     behind on the same path, leaning into the travel with its eyes ahead, then settling */
  moveTo(nx,ny,ms){return new Promise((res)=>{
    const a=at(cur),b=at(pal),s0=at(side),d0=now(side,'translate',Z),r0=now(lean,'rotate','0deg'),t0=now(lean,'translate',Z),g0=gaze?gaze.at('translate'):Z;
    stop(glide);put(cur,nx,ny);put(pal,nx,ny);const s1=ride(nx,ny,false);
    const dx=nx-a.x,dy=ny-a.y,d=Math.hypot(dx,dy);
    if(d<1||ms<=0)return res();
    const bend=Math.min(90,d*.2),mx=a.x+dx/2-dy/d*bend,my=a.y+dy/2+dx/d*bend,pts=[];
    for(let i=0;i<=20;i++){const t=ease(i/20),u=1-t;pts.push({x:u*u*a.x+2*u*t*mx+t*t*nx,y:u*u*a.y+2*u*t*my+t*t*ny})}
    const path=pts.map((p)=>tr(p.x,p.y)),ux=dx/d,uy=dy/d,all=ms+LAG,arrow=cur.animate(path.map((transform)=>({transform})),{duration:ms});
    arrow.onfinish=arrow.oncancel=()=>res();
    glide.push(arrow,pal.animate([{transform:tr(b.x,b.y)},...path.map((transform,i)=>({transform,offset:(LAG+i/20*ms)/all}))],{duration:all}));
    const aside=dodge(pts,ms,ux,uy,s0,s1,d0);if(aside)glide.push(aside);
    if(ha==='working'&&!calm.matches)for(let i=2;i<20;i+=3){const p=pts[i],d=document.createElement('div');d.className='tr';d.style.transform=tr(p.x,p.y);w.insertBefore(d,cur);
      d.animate([{opacity:0,scale:'1'},{opacity:.5,scale:'1',offset:.15},{opacity:0,scale:'.4'}],{duration:420,delay:ease(i/20)*ms,easing:'ease-out',fill:'both'}).onfinish=()=>d.remove()}
    if(calm.matches||!gaze)return;
    const tilt=ux*3*Math.min(1,d/320),T=all+420,o=(t)=>t/T;
    glide.push(lean.animate(eased([{rotate:r0,translate:t0},{rotate:deg(tilt),translate:Z,offset:o(all*.3)},{rotate:deg(tilt*.7),translate:Z,offset:o(all*.85)},
      {rotate:deg(-tilt*.45),translate:px(ux*2.5,uy*2.5),offset:o(all+110)},{rotate:deg(tilt*.15),translate:px(-ux*.6,-uy*.6),offset:o(all+260)},{rotate:'0deg',translate:Z}],soft),{duration:T}),
      gaze.animate(eased([{translate:g0},{translate:px(ux*4,uy*4),offset:o(all*.25)},{translate:px(ux*4,uy*4),offset:o(all*.85)},{translate:Z,offset:o(all+300)},{translate:Z}],soft),{duration:T}))})},
  react(k){if(!on||!gaze)return;const still=calm.matches;
    if(k==='click'||k==='double'||k==='right'){const n=k==='double'?2:1;ripple(n,k==='right');if(still)return;
      press(n);boing();eyes([{scale:'1 1'},{scale:'1 .45',offset:.35},{scale:'1 1'}],280);if(k==='right')glance(4,0,560);return}
    if(k==='grab'){if(still)return;stop(held);const s=flipX?-1:1;
      held.push(tip.animate([{scale:'1'},{scale:'.85'}],{duration:140,easing:'ease-out',fill:'forwards'}),
        squash.animate([{rotate:'0deg',scale:'1 1'},{rotate:deg(3*s),scale:'.98 1.03'}],{duration:260,easing:'cubic-bezier(.3,.7,.4,1)',fill:'forwards'}));return}
    if(k==='release'){ripple(1,false);const t0=now(tip,'scale','1'),r0=now(squash,'rotate','0deg'),s0=now(squash,'scale','1');stop(held);if(still)return;
      tip.animate(eased([{scale:t0},{scale:'1.08',offset:.45},{scale:'1'}],'ease-out'),{duration:280});
      squash.animate(eased([{rotate:r0,scale:s0},{rotate:deg(flipX?1:-1),scale:'1.02 .98',offset:.45},{rotate:'0deg',scale:'1 1'}],'ease-out'),{duration:380});return}
    if(k.startsWith('scroll-')){if(still)return;const v={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]}[k.slice(7)]||[0,1],n=px(v[0]*2.5,v[1]*2.5);
      glance(v[0]*4,v[1]*4,800);lean.animate([Z,n,Z,n,Z,n,Z].map((translate)=>({translate,easing:'ease-in-out'})),{duration:600});return}
    if(k==='key'){if(!still){nod();blink()}return}
    if(k==='look'){if(still)return;const s=String(M.eyeSwell);
      eyes([{scale:'1'},{scale:s,offset:.2},{scale:s,offset:.7},{scale:'1'}],900)}},
  /* typing: keystroke bounces (120ms each) while the eyes read along the line; it ends with a nod */
  activity(k){const g0=gaze&&loop.length?gaze.at('translate'):null;stop(loop);if(!on||!gaze||calm.matches)return;
    if(k==='typing'){const from=gaze.at('translate');
      loop.push(lean.animate([0,-1.5,0,-1,0,-1.5,0,-.8,0].map((y)=>({translate:'0px '+y+'px'})),{duration:480,iterations:Infinity}),
        gaze.animate([{translate:from},{translate:'-4px 1px'}],{duration:160,easing:'ease-out',fill:'forwards'}),
        gaze.animate(eased([{translate:'-4px 1px'},{translate:'4px 1px',offset:.8},{translate:'-4px 1px'}],soft),{duration:1100,delay:160,iterations:Infinity}));return}
    if(g0){gaze.animate([{translate:g0},{translate:Z}],{duration:200,easing:'ease-out'});nod()}},
  mood(m){bot.dataset.mood=m},
  /* Hey Appu's state around the tip; error shakes once and done bursts once, then both rest again after RESET */
  ha(s){clearTimeout(resetT);const was=ha;ha=s==='idle'?'':s;if(ha)w.dataset.ha=ha;else delete w.dataset.ha;
    if(s==='listening'&&was!=='listening')this.level(0);
    if(s==='error'){if(!calm.matches)tip.animate([0,-5,5,-4,4,-2,0].map((x)=>({translate:x+'px 0px'})),{duration:420,easing:'ease-in-out'});
      const r=document.createElement('div');r.className='r';r.style.borderColor='#ff6b66';cur.appendChild(r);
      r.animate([{transform:'scale(.5)',opacity:1},{transform:'scale(1.7)',opacity:0}],{duration:560,easing:'cubic-bezier(.23,1,.32,1)',fill:'both'}).onfinish=()=>r.remove()}
    if(s==='done'){burst.style.opacity='1';burst.replaceChildren();for(let i=0;i<8;i++){const d=document.createElement('i'),a=i/8*Math.PI*2,n=calm.matches?10:22;burst.appendChild(d);
      d.animate([{transform:'translate(0,0) scale(1)',opacity:1},{transform:'translate('+(Math.cos(a)*n).toFixed(1)+'px,'+(Math.sin(a)*n).toFixed(1)+'px) scale(.3)',opacity:0}],{duration:calm.matches?300:760,easing:'cubic-bezier(.22,1,.36,1)',fill:'both'})}}
    if(s==='error'||s==='done')resetT=setTimeout(()=>{if(ha===s){ha='';delete w.dataset.ha}},RESET)},
  /* the voice level, 0..1: the rings follow it up fast and down slow */
  level(v){v=Math.max(0,Math.min(1,+v||0));lv.classList.toggle('up',v>lvAt);lvAt=v;lv.style.transform='scale('+(1+v*.7).toFixed(3)+')';lv2.style.transform='scale('+(1.35+v*1.1).toFixed(3)+')'},
  /* the preview flight: a dashed mark where the step will land while it is checked; gone when it is decided */
  preview(x,y){ghost.style.transform=tr(x,y);ghost.classList.add('on');ghost.animate(pops(true),{duration:200,easing:'cubic-bezier(.2,.7,.3,1)'})},
  unpreview(){if(!ghost.classList.contains('on'))return;ghost.classList.remove('on');ghost.animate([{opacity:.9},{opacity:0}],{duration:160,easing:'ease-out'})},
  /* shrink and fade; a glide in flight lands meanwhile. Gone, the avatar's loops stop too: the hidden window stays
     loaded and unthrottled, so they would tick at display rate for as long as the app runs */
  hide(){if(!on)return;on=false;stop(held);stop(loop);w.classList.remove('on');clearTimeout(resetT);ha='';delete w.dataset.ha;ghost.classList.remove('on');
    outro=[tip.animate(pops(false),{duration:220,easing:'cubic-bezier(.4,0,.7,.2)'}),pop.animate(pops(false),{duration:220,easing:'cubic-bezier(.4,0,.7,.2)'})];
    outro[1].onfinish=()=>{bot.dataset.still=''}}
};
</script></body></html>`;
}
