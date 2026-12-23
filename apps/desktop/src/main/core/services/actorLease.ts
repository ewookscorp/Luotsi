import type { Actor, ActorLease } from './heyAppu/contracts';

/**
 * Who acts on this computer: Hey Appu or the bots' computer use, never both at once. Hey Appu holds it for a run and
 * lets go when the run ends. Bots take it with each computer call and keep it until their turn ends or they make no
 * call for `idleMs`; any number of bots share it (they already take turns on the screen in computer.ts). Whoever
 * comes second is refused and told who is acting.
 */
export class ActorLeaseHolder implements ActorLease {
  private held: { actor: Actor; lastAt: number; token: number } | undefined;
  private tokens = 0;

  constructor(private readonly idleMs: number, private readonly now: () => number = Date.now) {}

  acquire(actor: Actor): { ok: true; release: () => void } | { ok: false; holder: Actor } {
    const holder = this.holder();
    if (holder && holder.kind !== actor.kind) return { ok: false, holder };
    const token = ++this.tokens;
    this.held = { actor, lastAt: this.now(), token };
    return { ok: true, release: () => { if (this.held?.token === token) this.held = undefined; } };
  }

  holder(): Actor | undefined {
    const h = this.held;
    if (h && h.actor.kind === 'bot' && this.now() - h.lastAt >= this.idleMs) this.held = undefined;
    return this.held?.actor;
  }

  /** a bot's turn ended: it no longer holds the computer */
  turnEnded(threadId: string): void {
    if (this.held?.actor.kind === 'bot' && this.held.actor.threadId === threadId) this.held = undefined;
  }
}
