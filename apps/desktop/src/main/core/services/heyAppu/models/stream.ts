/** What the HTTP planners share: a response body read as text with the caller's stop, and a refusal's error code. */
import { PlannerError, type PlannerErrorCode } from '../contracts';

/** an HTTP refusal as the fallback chain reads it */
export function refusalCode(status: number): PlannerErrorCode {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429 || status === 529) return 'limit';
  if (status === 408 || status === 504) return 'timeout';
  if (status >= 500) return 'unavailable';
  return 'refused';
}

/** the body's text as it arrives; a cut that isn't the caller's own stop is a `PlannerError` */
export async function* readStream(body: ReadableStream<Uint8Array>, signal: AbortSignal, who: string): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  try {
    for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) yield decoder.decode(chunk, { stream: true });
    const rest = decoder.decode();
    if (rest) yield rest;
  } catch (e) {
    if (e instanceof PlannerError || signal.aborted) throw e;
    throw new PlannerError('unavailable', `${who}’s answer was cut off.`);
  }
}
