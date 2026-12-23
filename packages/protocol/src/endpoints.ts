import { z } from 'zod';
import { Id, Timestamp } from './entities';

/**
 * Model connections (Settings › Agents › Add): model providers and servers the user has a key for or runs, given to
 * OpenCode as providers of its own (`OPENCODE_CONFIG_CONTENT`), so their models show in OpenCode's model picker.
 * A provider from the list (`preset`: an id of @appubot/connections' `PROVIDER_PRESETS`: Anthropic, OpenRouter, Z.ai…),
 * Ollama and LM Studio on this computer, or any server of the user's own. Each speaks one of three request shapes
 * (`api`). An endpoint's API key stays on this computer (`model-endpoints.json`, this user's only), never on the wire.
 */

export const EndpointKind = z.enum(['ollama', 'lmstudio', 'openai']);
export type EndpointKind = z.infer<typeof EndpointKind>;

/** The request shape a server speaks: OpenAI Chat Completions (the default), OpenAI Responses, Anthropic Messages. */
export const EndpointApi = z.enum(['chat', 'responses', 'anthropic']);
export type EndpointApi = z.infer<typeof EndpointApi>;

/** The values a provider's address needs (a region, an account id), by field id. */
export const EndpointFields = z.record(z.string().regex(/^\w{1,20}$/), z.string().max(200));

/** What each kind starts with: the name and the server's OpenAI-compatible address. */
export const ENDPOINT_PRESETS: Record<EndpointKind, { name: string; baseUrl: string; needsKey: boolean }> = {
  ollama: { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', needsKey: false },
  lmstudio: { name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', needsKey: false },
  openai: { name: '', baseUrl: '', needsKey: false },
};

export const ModelEndpointSchema = z.object({
  id: Id,
  kind: EndpointKind,
  name: z.string().min(1).max(40),
  /** the server's OpenAI-compatible base address, `/v1` included (`http://127.0.0.1:11434/v1`) */
  baseUrl: z.string(),
  /** the models offered to OpenCode, as the server names them */
  models: z.array(z.string()),
  /** whether an API key is saved for it (the key itself never leaves the computer's files) */
  keySaved: z.boolean(),
  /** how OpenCode knows it: its models show as `<providerKey>/<model>` */
  providerKey: z.string(),
  createdAt: Timestamp,
  /** the provider it was added from (absent: Ollama, LM Studio or a server of the user's own) */
  preset: z.string().optional(),
  /** absent: `chat` */
  api: EndpointApi.optional(),
  fields: EndpointFields.optional(),
});
export type ModelEndpoint = z.infer<typeof ModelEndpointSchema>;
