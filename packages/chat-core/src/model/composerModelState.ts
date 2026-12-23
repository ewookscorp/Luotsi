/**
 * The model and options a composer shows and sends: its draft's pick where that applies, else the chat's own, else
 * the project's, each resolved against what the agents list now.
 */
import {
  type ModelSelection,
  type ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
} from "@appubot/protocol";
import { normalizeModelSlug } from "@appubot/protocol";

import { defaultInstanceIdForDriver } from "./modelDefaults";
import {
  type ModelPickerSettings,
  readInstanceCustomModels,
  resolveAppModelSelection,
  resolveAppModelSelectionForInstance,
} from "./modelSelection";
import { getDefaultServerModel } from "./providerModels";
import type { ServerProvider } from "./serverProvider";

export type ProviderOptionSelectionsByProvider = Partial<
  Record<string, ReadonlyArray<ProviderOptionSelection>>
>;

/** What a composer's draft holds of the model: a pick per instance, and whether the person made it. */
export interface ComposerDraftModelState {
  modelSelectionByProvider: Partial<Record<ProviderInstanceId, ModelSelection>>;
  activeProvider: ProviderInstanceId | null;
  modelSelectionExplicit?: boolean;
}

/**
 * A draft is seeded from sticky state, project defaults, prompt links, or a carried selection.
 * That seed is what an unstarted thread sends; once the thread has started, its own selection
 * wins unless the user picked a model or traits for it.
 */
export function draftModelSelectionApplies(
  draft: Pick<ComposerDraftModelState, "modelSelectionExplicit"> | null | undefined,
  threadStarted: boolean,
): boolean {
  return !threadStarted || draft?.modelSelectionExplicit === true;
}

export interface EffectiveComposerModelState {
  selectedModel: string;
  modelOptions: ProviderOptionSelectionsByProvider | null;
}

function selectionsByInstance(
  modelSelection: ModelSelection | null | undefined,
): Partial<Record<string, ModelSelection>> | null {
  return modelSelection ? { [modelSelection.instanceId]: modelSelection } : null;
}

function modelSelectionByProviderToOptions(
  map: Partial<Record<string, ModelSelection>> | null | undefined,
): ProviderOptionSelectionsByProvider | null {
  if (!map) return null;
  const result: ProviderOptionSelectionsByProvider = {};
  for (const [provider, selection] of Object.entries(map)) {
    if (selection?.options && selection.options.length > 0) {
      result[provider] = selection.options;
    }
  }
  return Object.keys(result).length > 0 ? result : null;
}

// Static aliases are shared across instances; exact custom slugs and catalog aliases are not.
function composerModelIdentity(
  input: {
    providers: ReadonlyArray<ServerProvider>;
    settings: ModelPickerSettings;
    selectedProvider: ProviderDriverKind;
  },
  instanceId: ProviderInstanceId,
  model: string | undefined,
) {
  const isCustom =
    input.providers
      .find((provider) => provider.instanceId === instanceId)
      ?.models.some((entry) => entry.slug === model && entry.isCustom) ||
    readInstanceCustomModels(input.settings, instanceId, input.selectedProvider).some(
      (entry) => entry.slug === model,
    );
  return isCustom ? model : normalizeModelSlug(model, input.selectedProvider);
}

export function deriveEffectiveComposerModelState(input: {
  draft:
    | Pick<
        ComposerDraftModelState,
        "modelSelectionByProvider" | "activeProvider" | "modelSelectionExplicit"
      >
    | null
    | undefined;
  threadStarted: boolean;
  providers: ReadonlyArray<ServerProvider>;
  selectedProvider: ProviderDriverKind;
  selectedInstanceId?: ProviderInstanceId | null | undefined;
  /** The instance the draft, thread or project asked for; differs from the selection on fallback. */
  requestedInstanceId?: ProviderInstanceId | null | undefined;
  threadModelSelection: ModelSelection | null | undefined;
  projectModelSelection: ModelSelection | null | undefined;
  settings: ModelPickerSettings;
}): EffectiveComposerModelState {
  const draft = draftModelSelectionApplies(input.draft, input.threadStarted) ? input.draft : null;
  const baseSelection = input.threadModelSelection ?? input.projectModelSelection;
  const baseModelCandidate = baseSelection?.model ?? null;
  const preserveThreadModel =
    input.selectedInstanceId !== null &&
    input.selectedInstanceId !== undefined &&
    input.threadModelSelection?.instanceId === input.selectedInstanceId;
  const baseModel =
    (input.selectedInstanceId
      ? resolveAppModelSelectionForInstance(
          input.selectedInstanceId,
          input.settings,
          input.providers,
          baseModelCandidate,
          { preserveUnavailableSelection: preserveThreadModel },
        )
      : null) ??
    // Antigravity has no static model or cross-account catalog fallback.
    (input.selectedProvider === "antigravity" && input.selectedInstanceId ? "" : null) ??
    resolveAppModelSelection(
      input.selectedProvider,
      input.settings,
      input.providers,
      baseModelCandidate,
    ) ??
    normalizeModelSlug(baseModelCandidate, input.selectedProvider) ??
    getDefaultServerModel(input.providers, input.selectedProvider);
  const instanceSelection = input.selectedInstanceId
    ? draft?.modelSelectionByProvider?.[input.selectedInstanceId]
    : undefined;
  // Legacy driver-keyed drafts belong to the default instance.
  const legacySelection =
    input.selectedInstanceId &&
    input.selectedInstanceId !== defaultInstanceIdForDriver(input.selectedProvider)
      ? undefined
      : draft?.modelSelectionByProvider?.[ProviderInstanceId.make(input.selectedProvider)];
  const activeSelection = instanceSelection ?? legacySelection;
  const activeSelectionInstanceId = instanceSelection
    ? (input.selectedInstanceId ?? ProviderInstanceId.make(input.selectedProvider))
    : ProviderInstanceId.make(input.selectedProvider);
  const selectedModel = activeSelection?.model
    ? (resolveAppModelSelectionForInstance(
        activeSelectionInstanceId,
        input.settings,
        input.providers,
        activeSelection.model,
        { preserveUnavailableSelection: true },
      ) ??
      (input.selectedProvider === "antigravity" ? "" : null) ??
      resolveAppModelSelection(
        input.selectedProvider,
        input.settings,
        input.providers,
        activeSelection.model,
      ))
    : baseModel;
  // Base options belong to the base model, so a draft pick of another model gets none of them.
  const draftPicksOtherModel =
    !!activeSelection?.model &&
    composerModelIdentity(input, activeSelectionInstanceId, activeSelection.model) !==
      composerModelIdentity(
        input,
        baseSelection?.instanceId ?? activeSelectionInstanceId,
        baseSelection?.model,
      );
  // An existing thread's options, even none, outrank the project's. Next to draft options, they
  // fill in only for the model they were stored with. Each source keeps its selections so a
  // fallback instance can check which model its options belong to.
  const optionsFrom = (optionSelections: Partial<Record<string, ModelSelection>> | null) =>
    withFallbackInstanceOptions({
      ...input,
      modelOptions: modelSelectionByProviderToOptions(optionSelections),
      optionSelections,
      selectedModel,
    });
  const draftOptions = optionsFrom(draft?.modelSelectionByProvider ?? null);
  const storedIsShownModel =
    baseSelection != null &&
    isSameModel(input, baseSelection, {
      instanceId: input.selectedInstanceId ?? baseSelection.instanceId,
      model: selectedModel,
    });
  const storedOptions = optionsFrom(
    !draftPicksOtherModel && (draftOptions === null || storedIsShownModel)
      ? selectionsByInstance(baseSelection)
      : null,
  );

  return {
    selectedModel,
    modelOptions: draftOptions || storedOptions ? { ...storedOptions, ...draftOptions } : null,
  };
}

/**
 * When the requested instance is disabled or unavailable, the composer shows another instance of
 * the same driver. When that instance has no options of its own and shows the model the requested
 * instance's options were picked with, it takes those options instead of the model's defaults.
 */
function withFallbackInstanceOptions(input: {
  readonly modelOptions: ProviderOptionSelectionsByProvider | null;
  readonly optionSelections: Partial<Record<string, ModelSelection>> | null;
  readonly selectedModel: string;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly selectedProvider: ProviderDriverKind;
  readonly selectedInstanceId?: ProviderInstanceId | null | undefined;
  readonly requestedInstanceId?: ProviderInstanceId | null | undefined;
  readonly settings: ModelPickerSettings;
}): ProviderOptionSelectionsByProvider | null {
  const { modelOptions, selectedInstanceId, requestedInstanceId } = input;
  if (
    !modelOptions ||
    !selectedInstanceId ||
    !requestedInstanceId ||
    selectedInstanceId === requestedInstanceId ||
    modelOptions[selectedInstanceId] !== undefined
  ) {
    return modelOptions;
  }
  const requestedOptions = modelOptions[requestedInstanceId];
  const requestedProvider = input.providers.find(
    (provider) => provider.instanceId === requestedInstanceId,
  );
  const sameModel = isSameModel(
    input,
    {
      instanceId: requestedInstanceId,
      model: input.optionSelections?.[requestedInstanceId]?.model,
    },
    { instanceId: selectedInstanceId, model: input.selectedModel },
  );
  if (!requestedOptions || requestedProvider?.driver !== input.selectedProvider || !sameModel) {
    return modelOptions;
  }
  return { ...modelOptions, [selectedInstanceId]: requestedOptions };
}

interface InstanceModel {
  readonly instanceId: ProviderInstanceId;
  readonly model: string | undefined;
}

export function isSameModel(
  input: {
    readonly providers: ReadonlyArray<ServerProvider>;
    readonly selectedProvider: ProviderDriverKind;
    readonly settings: ModelPickerSettings;
  },
  a: InstanceModel,
  b: InstanceModel,
): boolean {
  return (
    a.model === b.model ||
    composerModelIdentity(input, a.instanceId, a.model) ===
      composerModelIdentity(input, b.instanceId, b.model)
  );
}
