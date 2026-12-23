import { describe, expect, it } from 'vitest';
import {
  DEFAULT_VARIANT_CHOICE_ID, ProviderInstanceId, agentModels, getProviderOptionCurrentLabel, getProviderOptionCurrentValue, inferDefaultVariant, labelFreeModels,
  openCodeModelName, openCodeOlderModels, openCodeVariantDescriptors, pickSelections, pickedDescriptors, reasoningSelect, variantLabel, type AgentSessionRow, type CatalogModel,
} from './index';

const lv = (...ids: string[]) => ids.map((id) => ({ id, name: id }));
const levels = (m: CatalogModel | undefined) => reasoningSelect(m?.capabilities?.optionDescriptors)?.options.map((o) => o.label + (o.isDefault ? '*' : '')) ?? [];
const byId = (models: CatalogModel[], id: string) => models.find((m) => m.id === id);
const OPENCODE = ProviderInstanceId.make('opencode');
/** A model's level as the pickers read it for a pick: the value, and its name. */
function shownLevel(model: CatalogModel, effort: string): { value: string | boolean | undefined; label: string | undefined } {
  const descriptors = model.capabilities?.optionDescriptors ?? [];
  const selection = { instanceId: OPENCODE, model: model.id, options: pickSelections(descriptors, { effort }) };
  const select = reasoningSelect(pickedDescriptors(descriptors, { effort }));
  return { value: getProviderOptionCurrentValue(select, selection), label: getProviderOptionCurrentLabel(select, selection) };
}

/** What OpenCode 2.4's session lists with OpenCode's own, Anthropic and Cloudflare Workers AI signed in, each model with the levels read for it. */
const ROWS: AgentSessionRow[] = labelFreeModels([
  { id: 'anthropic/claude-fable-5', name: 'Anthropic / Claude Fable 5', efforts: lv('low', 'medium', 'high', 'xhigh', 'max', 'default') },
  { id: 'anthropic/claude-haiku-4-5', name: 'Anthropic / Claude Haiku 4.5 (latest)', efforts: lv('none', 'high', 'max', 'default') },
  { id: 'cloudflare-workers-ai/@cf/deepseek-ai/deepseek-v4.1-flash-1017', name: 'Cloudflare Workers AI / DeepSeek V4.1 Flash 1017', efforts: lv('none', 'low', 'high', 'max', 'default') },
  { id: 'cloudflare-workers-ai/@cf/google/gemma-4-26b-a4b-it', name: 'Cloudflare Workers AI / Gemma 4 26B A4B IT', efforts: lv('none', 'thinking', 'default') },
  { id: 'cloudflare-workers-ai/@cf/meta/llama-guard-3-8b', name: 'Cloudflare Workers AI / Llama Guard 3 8B', efforts: [] },
  { id: 'opencode/big-pickle', name: 'OpenCode / Big Pickle', efforts: [] },
  { id: 'opencode/deepseek-v4.1-flash-free', name: 'OpenCode / DeepSeek V4.1 Flash Free', efforts: lv('low', 'high', 'max', 'default') },
  { id: 'opencode/flint-40b-free', name: 'OpenCode / Flint 40B Free', efforts: lv('low', 'medium', 'high', 'xhigh', 'max', 'default') },
  { id: 'opencode/hy4-flash-free', name: 'OpenCode / Hy4 flash Free', efforts: lv('none', 'high', 'default') },
  { id: 'opencode/iceman-free', name: 'OpenCode / Iceman Free', efforts: [] },
  { id: 'opencode/nemotron-3.5-super-vl-free', name: 'OpenCode / Nemotron 3.5 Super VL Free', efforts: lv('none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'default') },
  { id: 'opencode/seaglass-alpha-free', name: 'OpenCode / Seaglass Alpha Free' },
]);

describe("a model's default level", () => {
  it('is the only level of a model with one', () => {
    expect(inferDefaultVariant('cloudflare-workers-ai', ['thinking'])).toBe('thinking');
  });
  it("is Medium for OpenCode's own and OpenAI's models, else High", () => {
    expect(inferDefaultVariant('opencode', ['low', 'medium', 'high'])).toBe('medium');
    expect(inferDefaultVariant('opencode', ['low', 'high', 'max'])).toBe('high');
    expect(inferDefaultVariant('opencode-go', ['none', 'high'])).toBe('high');
    expect(inferDefaultVariant('openai', ['low', 'medium'])).toBe('medium');
    expect(inferDefaultVariant('opencode', ['none', 'thinking'])).toBeUndefined();
  });
  it("is High for Anthropic's and Google's models", () => {
    expect(inferDefaultVariant('anthropic', ['low', 'medium', 'high'])).toBe('high');
    expect(inferDefaultVariant('google-vertex', ['low', 'high'])).toBe('high');
    expect(inferDefaultVariant('anthropic', ['low', 'medium'])).toBeUndefined();
  });
  it("can't be told for any other backend's model", () => {
    expect(inferDefaultVariant('cloudflare-workers-ai', ['low', 'medium', 'high'])).toBeUndefined();
  });
});

describe("a model's levels", () => {
  it("are its variants, never OpenCode's own default, with the default marked", () => {
    const [select] = openCodeVariantDescriptors('opencode/deepseek-v4.1-flash-free', lv('low', 'high', 'max', 'default'));
    expect(select).toMatchObject({ id: 'variant', label: 'Reasoning', type: 'select', currentValue: 'high' });
    expect(select!.type === 'select' && select!.options).toEqual([{ id: 'low', label: 'Low' }, { id: 'high', label: 'High', isDefault: true }, { id: 'max', label: 'Max' }]);
  });
  it('lead with a Default choice where the default cannot be told', () => {
    const [select] = openCodeVariantDescriptors('cloudflare-workers-ai/@cf/google/gemma-4-26b-a4b-it', lv('none', 'thinking', 'default'));
    expect(select!.type === 'select' && select!.options).toEqual([{ id: DEFAULT_VARIANT_CHOICE_ID, label: 'Default' }, { id: 'none', label: 'None' }, { id: 'thinking', label: 'Thinking' }]);
    expect(select!.currentValue).toBe(DEFAULT_VARIANT_CHOICE_ID);
  });
  it('are none for a model with no variants', () => {
    expect(openCodeVariantDescriptors('opencode/big-pickle', [])).toEqual([]);
    expect(openCodeVariantDescriptors('opencode/big-pickle', lv('default'))).toEqual([]);
  });
  it('are named in title case', () => {
    expect(['none', 'minimal', 'xhigh', 'max', 'thinking'].map(variantLabel)).toEqual(['None', 'Minimal', 'Extra High', 'Max', 'Thinking']);
  });
});

describe('the older models', () => {
  /** every model OpenCode 2.4 listed on 2026-12-02 with OpenCode's own, Anthropic and Cloudflare Workers AI signed in */
  const LISTED = [
    'anthropic/claude-fable-5', 'anthropic/claude-fable-5-1', 'anthropic/claude-fable-5-2', 'anthropic/claude-fable-5-2-fast', 'anthropic/claude-haiku-4-5',
    'anthropic/claude-haiku-4-5-20251001', 'anthropic/claude-haiku-5-5', 'anthropic/claude-opus-4-6', 'anthropic/claude-opus-4-7', 'anthropic/claude-opus-4-8',
    'anthropic/claude-opus-5', 'anthropic/claude-opus-5-fast', 'anthropic/claude-opus-5-5', 'anthropic/claude-opus-5-5-fast', 'anthropic/claude-sonnet-4-6',
    'anthropic/claude-sonnet-5', 'anthropic/claude-sonnet-5-5', 'cloudflare-workers-ai/@cf/aisingapore/gemma-sea-lion-v4-27b-it', 'cloudflare-workers-ai/@cf/cloudflare/clairic-flash',
    'cloudflare-workers-ai/@cf/daily-co/phonellm-mini-alpha-2', 'cloudflare-workers-ai/@cf/deepseek-ai/deepseek-v4.1-flash-1017', 'cloudflare-workers-ai/@cf/google/gemma-4-26b-a4b-it',
    'cloudflare-workers-ai/@cf/ibm-granite/granite-4.0-h-micro', 'cloudflare-workers-ai/@cf/meta/llama-3.2-11b-vision-instruct', 'cloudflare-workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    'cloudflare-workers-ai/@cf/meta/llama-4-scout-17b-16e-instruct', 'cloudflare-workers-ai/@cf/meta/llama-guard-3-8b', 'cloudflare-workers-ai/@cf/mistralai/mistral-small-3.1-24b-instruct',
    'cloudflare-workers-ai/@cf/openai/gpt-oss-120b', 'cloudflare-workers-ai/@cf/openai/gpt-oss-20b', 'cloudflare-workers-ai/@cf/qwen/qwen2.5-coder-32b-instruct', 'cloudflare-workers-ai/@cf/qwen/qwen3.8-27b',
    'cloudflare-workers-ai/@cf/thinkingmachines/inkling-2-small', 'cloudflare-workers-ai/@cf/zai-org/glm-4.7-flash', 'cloudflare-workers-ai/@cf/zai-org/glm-5.3', 'opencode/big-pickle',
    'opencode/deepseek-v4.1-flash-free', 'opencode/flint-40b-free', 'opencode/hy4-flash-free', 'opencode/iceman-free', 'opencode/mimo-v2.6-flash-free', 'opencode/nemotron-3.5-lightning-free',
    'opencode/nemotron-3.5-super-vl-free', 'opencode/seaglass-alpha-free', 'opencode/tidepool-alpha-free',
  ];

  it("are a backend's earlier releases of a line it lists a later one of", () => {
    expect([...openCodeOlderModels(LISTED)].sort()).toEqual([
      'anthropic/claude-fable-5', 'anthropic/claude-fable-5-1', 'anthropic/claude-haiku-4-5', 'anthropic/claude-haiku-4-5-20251001', 'anthropic/claude-opus-4-6', 'anthropic/claude-opus-4-7',
      'anthropic/claude-opus-4-8', 'anthropic/claude-opus-5', 'anthropic/claude-opus-5-fast', 'anthropic/claude-sonnet-4-6', 'anthropic/claude-sonnet-5',
    ]);
  });
  it("leave a line's sizes, and its one release under two ids, as they are", () => {
    expect(openCodeOlderModels(['cloudflare-workers-ai/@cf/openai/gpt-oss-120b', 'cloudflare-workers-ai/@cf/openai/gpt-oss-20b']).size).toBe(0);
    expect(openCodeOlderModels(['anthropic/claude-haiku-4-5', 'anthropic/claude-haiku-4-5-20251001']).size).toBe(0);
    expect(openCodeOlderModels(['opencode/nemotron-3.5-lightning-free', 'opencode/nemotron-3.5-super-vl-free']).size).toBe(0);
  });
  it('never count a release of another backend', () => {
    expect(openCodeOlderModels(['anthropic/claude-opus-5', 'opencode/claude-opus-5-5']).size).toBe(0);
  });
  it('are marked in the catalog, the latest of each line and every other model left current', () => {
    const models = agentModels({ providerId: 'opencode', rows: LISTED.map((id) => ({ id, name: id })) }).models;
    expect(models.filter((m) => m.isLegacy).map((m) => m.id).sort()).toEqual([...openCodeOlderModels(LISTED)].sort());
    expect(models.filter((m) => !m.isLegacy)).toHaveLength(34);
    expect(agentModels({ providerId: 'cursor', rows: [{ id: 'gpt-5', name: 'GPT-5' }, { id: 'gpt-5-5', name: 'GPT-5.5' }] }).models.some((m) => m.isLegacy)).toBe(false);
  });
});

describe("a model's name", () => {
  it('loses its backend, which is kept beside it unless it is OpenCode itself', () => {
    expect(openCodeModelName('anthropic/claude-fable-5', 'Anthropic / Claude Fable 5')).toEqual({ name: 'Claude Fable 5', subProvider: 'Anthropic' });
    expect(openCodeModelName('cloudflare-workers-ai/@cf/meta/llama-guard-3-8b', 'Cloudflare Workers AI / Llama Guard 3 8B')).toEqual({ name: 'Llama Guard 3 8B', subProvider: 'Cloudflare Workers AI' });
    expect(openCodeModelName('opencode/big-pickle', 'Big Pickle (Free)')).toEqual({ name: 'Big Pickle (Free)' });
    expect(openCodeModelName('opencode/gpt-7', 'OpenCode / GPT-7')).toEqual({ name: 'GPT-7' });
  });
  it('reads the names OpenCode sent before 2.4 the same way', () => {
    expect(openCodeModelName('github-copilot/gpt-6.1-terra', 'github-copilot/GPT-6.1 Terra')).toEqual({ name: 'GPT-6.1 Terra', subProvider: 'Github Copilot' });
    expect(openCodeModelName('github-copilot/gpt-6.1-terra', 'GPT-6.1 Terra')).toEqual({ name: 'GPT-6.1 Terra', subProvider: 'Github Copilot' });
  });
});

describe("OpenCode's catalog", () => {
  const { models } = agentModels({ providerId: 'opencode', rows: ROWS, startModelId: 'opencode/big-pickle' });

  it('lists every model by its name, the free ones marked, each backend beside its models', () => {
    expect(models.map((m) => (m.subProvider ? `${m.name} [${m.subProvider}]` : m.name))).toEqual([
      'Big Pickle (Free)',
      'Claude Fable 5 [Anthropic]',
      'Claude Haiku 4.5 (latest) [Anthropic]',
      'DeepSeek V4.1 Flash 1017 [Cloudflare Workers AI]',
      'DeepSeek V4.1 Flash (Free)',
      'Flint 40B (Free)',
      'Gemma 4 26B A4B IT [Cloudflare Workers AI]',
      'Hy4 flash (Free)',
      'Iceman (Free)',
      'Llama Guard 3 8B [Cloudflare Workers AI]',
      'Nemotron 3.5 Super VL (Free)',
      'Seaglass Alpha (Free)',
    ]);
  });

  it('gives each model its own levels and marks its default', () => {
    expect(levels(byId(models, 'opencode/deepseek-v4.1-flash-free'))).toEqual(['Low', 'High*', 'Max']);
    expect(levels(byId(models, 'opencode/flint-40b-free'))).toEqual(['Low', 'Medium*', 'High', 'Extra High', 'Max']);
    expect(levels(byId(models, 'opencode/hy4-flash-free'))).toEqual(['None', 'High*']);
    expect(levels(byId(models, 'opencode/nemotron-3.5-super-vl-free'))).toEqual(['None', 'Minimal', 'Low', 'Medium*', 'High', 'Extra High']);
    expect(levels(byId(models, 'anthropic/claude-fable-5'))).toEqual(['Low', 'Medium', 'High*', 'Extra High', 'Max']);
    expect(levels(byId(models, 'cloudflare-workers-ai/@cf/google/gemma-4-26b-a4b-it'))).toEqual(['Default', 'None', 'Thinking']);
    expect(levels(byId(models, 'cloudflare-workers-ai/@cf/deepseek-ai/deepseek-v4.1-flash-1017'))).toEqual(['Default', 'None', 'Low', 'High', 'Max']);
  });

  it('gives a model with no variants no levels, and leaves one not read yet unknown', () => {
    expect(byId(models, 'opencode/big-pickle')!.capabilities).toEqual({ optionDescriptors: [] });
    expect(byId(models, 'opencode/iceman-free')!.capabilities).toEqual({ optionDescriptors: [] });
    expect(byId(models, 'opencode/seaglass-alpha-free')!.capabilities).toBeNull();
  });

  it('picks no level until the person picks one', () => {
    const deepseek = byId(models, 'opencode/deepseek-v4.1-flash-free')!;
    // nothing picked, and OpenCode's own default as a running chat reports it
    expect(shownLevel(deepseek, '').value).toBeUndefined();
    expect(shownLevel(deepseek, 'default').value).toBeUndefined();
    expect(shownLevel(deepseek, 'max')).toEqual({ value: 'max', label: 'Max' });
    // a level of another model is no pick here
    expect(shownLevel(deepseek, 'xhigh').value).toBeUndefined();
  });

  it('stands on the Default choice where the default cannot be told', () => {
    const gemma = byId(models, 'cloudflare-workers-ai/@cf/google/gemma-4-26b-a4b-it')!;
    expect(shownLevel(gemma, '')).toEqual({ value: DEFAULT_VARIANT_CHOICE_ID, label: 'Default' });
    expect(shownLevel(gemma, 'default').value).toBe(DEFAULT_VARIANT_CHOICE_ID);
    expect(shownLevel(gemma, 'thinking')).toEqual({ value: 'thinking', label: 'Thinking' });
  });

  it("still tells apps from before 2026-12-03 the levels as the session lists them, OpenCode's own default among them", () => {
    const deepseek = byId(models, 'opencode/deepseek-v4.1-flash-free')!;
    expect(deepseek.efforts?.map((e) => e.id)).toEqual(['low', 'high', 'max', 'default']);
    expect(deepseek.defaultEffort).toBe('default');
    expect(byId(models, 'opencode/big-pickle')!.efforts).toEqual([]);
    expect(byId(models, 'opencode/seaglass-alpha-free')!.efforts).toBeUndefined();
  });

  it('keeps the model a chat starts on', () => {
    expect(models.filter((m) => m.isDefault).map((m) => m.id)).toEqual(['opencode/big-pickle']);
  });
});
