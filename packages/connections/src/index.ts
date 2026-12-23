/**
 * @appubot/connections: model providers as connections. Presets for each provider, three request shapes (OpenAI Chat
 * Completions, OpenAI Responses, Anthropic Messages) streamed as one kind of event, model lists and a key check. Uses
 * fetch and web streams only, so it runs unchanged in a Cloudflare Worker, a browser, or Node.
 */
export * from './types';
export * from './presets';
export * from './models';
export * from './stream';
export * from './check';
export { connectionHeaders, joinUrl, authStyle, isAnthropicApi, errorText, ANTHROPIC_VERSION } from './http';
export { readSse, type SseEvent } from './sse';
export { chatBody, streamChat } from './adapters/chat';
export { responsesBody, streamResponses } from './adapters/responses';
export { anthropicBody, streamAnthropic, ANTHROPIC_DEFAULT_MAX_TOKENS } from './adapters/anthropic';
