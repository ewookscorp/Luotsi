// Hey Appu's Live mode in this window: the microphone and the realtime call's data channel over WebRTC. The computer
// (`heyAppu.live.*`) answers the offer through the person's Codex and runs the call's brain: every event the channel
// brings goes to it as it came (`heyAppu.live.event`), and what it wants sent comes back by asking (`heyAppu.live.next`),
// so the screen it shows the voice never goes through the event stream. The voice's audio plays here.
import { errorMessage, rpc } from '../../lib/gateway';
import { closeStream, openMic } from './audio';
import { voiceLog } from './voiceLog';

/** a data channel message larger than this isn't sent (the channel's own limit, when it says none) */
const MESSAGE_MAX = 256 * 1024;
/** after a failed `next`, the next ask waits this long */
const RETRY_MS = 500;

export class HeyAppuLiveCall {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private stream: MediaStream | null = null;
  private audio: HTMLAudioElement | null = null;
  private callId: string | null = null;
  private alive = true;

  constructor(private readonly onEnd: (why?: string) => void = () => undefined) {}

  /** Connects the call; throws when it can't start (no Codex, consent refused, no microphone). */
  async start(): Promise<void> {
    this.stream = await openMic();
    if (!this.alive) return this.close();
    const pc = new RTCPeerConnection();
    this.pc = pc;
    for (const track of this.stream.getAudioTracks()) pc.addTrack(track, this.stream);
    const dc = pc.createDataChannel('oai-events');
    this.dc = dc;
    pc.ontrack = (e) => this.play(e.streams[0] ?? new MediaStream([e.track]));
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') this.end('lost'); };
    dc.onmessage = (e) => this.incoming(e.data);
    dc.onopen = () => void this.pump();
    dc.onclose = () => this.end();
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const answer = await rpc('heyAppu.live.start', { sdp: offer.sdp ?? '' }, { timeoutMs: 120_000 });
      this.callId = answer.callId;
      if (!this.alive) return this.close();
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
    } catch (e) {
      this.close();
      throw e;
    }
    voiceLog('hey appu live connected');
  }

  private incoming(data: unknown): void {
    const callId = this.callId;
    if (!callId || typeof data !== 'string') return;
    let event: unknown;
    try { event = JSON.parse(data); } catch { return; }
    if (!event || typeof event !== 'object' || Array.isArray(event)) return;
    // audio the voice speaks travels as media, never here; anything this large is nothing the computer reads
    if (data.length > 64 * 1024) return;
    void rpc('heyAppu.live.event', { callId, event: event as Record<string, unknown> }).catch(() => undefined);
  }

  /** what the computer wants sent, sent as it comes, until the call ends */
  private async pump(): Promise<void> {
    while (this.alive && this.callId && this.dc?.readyState === 'open') {
      const callId = this.callId;
      let events: Record<string, unknown>[];
      try {
        ({ events } = await rpc('heyAppu.live.next', { callId }, { timeoutMs: 30_000 }));
      } catch (e) {
        const message = errorMessage(e);
        if (/ended|not.?found/i.test(message)) { this.end(); return; }
        await new Promise((r) => setTimeout(r, RETRY_MS));
        continue;
      }
      const max = this.pc?.sctp?.maxMessageSize || MESSAGE_MAX;
      for (const event of events) {
        const text = JSON.stringify(event);
        if (text.length > max) { voiceLog('hey appu live: event too large', { type: String(event.type) }); continue; }
        if (this.dc?.readyState === 'open') this.dc.send(text);
      }
    }
  }

  private play(remote: MediaStream): void {
    const audio = this.audio ?? new Audio();
    audio.autoplay = true;
    audio.srcObject = remote;
    void audio.play().catch(() => undefined);
    this.audio = audio;
  }

  setMuted(muted: boolean): void {
    this.stream?.getAudioTracks().forEach((track) => { track.enabled = !muted; });
  }

  /** Ends the call (the computer ends its run). */
  end(why?: string): void {
    if (!this.alive) return;
    this.alive = false;
    this.close();
    this.onEnd(why);
  }

  private close(): void {
    const callId = this.callId;
    this.callId = null;
    if (callId) void rpc('heyAppu.live.stop', { callId }).catch(() => undefined);
    this.dc?.close();
    this.pc?.close();
    this.dc = null;
    this.pc = null;
    if (this.audio) { this.audio.pause(); this.audio.srcObject = null; }
    closeStream(this.stream);
    this.stream = null;
  }
}
