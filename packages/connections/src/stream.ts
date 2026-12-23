import { streamAnthropic } from './adapters/anthropic';
import { streamChat } from './adapters/chat';
import { streamResponses } from './adapters/responses';
import type { CallOptions, Connection, FinishReason, ModelEvent, ModelRequest, ToolCallPart, Usage } from './types';

/** Stream one answer from `c` in its own request shape; the events are the same for all three. */
export function streamModel(c: Connection, req: ModelRequest, o: CallOptions = {}): AsyncGenerator<ModelEvent> {
  if (c.api === 'anthropic') return streamAnthropic(c, req, o);
  if (c.api === 'responses') return streamResponses(c, req, o);
  return streamChat(c, req, o);
}

export interface Completion { text: string; reasoning: string; toolCalls: ToolCallPart[]; usage?: Usage; finish: FinishReason }

/** One whole answer (streamed underneath). */
export async function completeModel(c: Connection, req: ModelRequest, o: CallOptions = {}): Promise<Completion> {
  const out: Completion = { text: '', reasoning: '', toolCalls: [], finish: 'stop' };
  for await (const e of streamModel(c, req, o)) {
    if (e.type === 'text') out.text += e.text;
    else if (e.type === 'reasoning') out.reasoning += e.text;
    else if (e.type === 'tool-call') out.toolCalls.push({ type: 'tool-call', id: e.id, name: e.name, input: e.input });
    else if (e.type === 'usage') out.usage = e.usage;
    else out.finish = e.reason;
  }
  return out;
}
