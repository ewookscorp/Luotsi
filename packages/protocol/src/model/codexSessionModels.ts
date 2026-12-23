import type { ModelCapabilities, ProviderOptionDescriptor } from "./contracts";
import { codexModelFamily } from "./options";

const REASONING_EFFORT_LABELS: Readonly<Record<string, string>> = {
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
  ultra: "Ultra",
};

const DEFAULT_SERVICE_TIER_ID = "default";

const SERVICE_TIER_DESCRIPTIONS: Readonly<Record<string, string>> = {
  ultrafast: "Even faster, more expensive",
};

const CYBER_ACCESS_PROGRAM_LABELS: Readonly<Record<string, string>> = {
  standard: "Standard",
  daybreakBlue: "Daybreak Blue",
  daybreakRed: "Daybreak Red",
};

function reasoningEffortLabel(reasoningEffort: string): string {
  return REASONING_EFFORT_LABELS[reasoningEffort] ?? reasoningEffort;
}

/** A model as Codex lists it: its reasoning levels, the one it runs at when none is picked, and its speed tiers. */
export interface CodexListedModel {
  readonly model: string;
  readonly supportedReasoningEfforts: ReadonlyArray<{ readonly reasoningEffort: string; readonly description?: string }>;
  readonly defaultReasoningEffort?: string | null | undefined;
  readonly serviceTiers?:
    | ReadonlyArray<{ readonly id: string; readonly name: string; readonly description?: string }>
    | null
    | undefined;
  readonly additionalSpeedTiers?: ReadonlyArray<string> | null | undefined;
  readonly defaultServiceTier?: string | null | undefined;
  readonly availableAccessPrograms?: { readonly cyber?: ReadonlyArray<string> | undefined } | undefined;
  readonly [key: string]: unknown;
}

export function codexDefaultReasoningEffortOverride(model: string): "medium" | undefined {
  return codexModelFamily(model) === "gpt-6-astra" ? "medium" : undefined;
}

export function mapCodexModelCapabilities(model: CodexListedModel): ModelCapabilities {
  const reasoningOptions = model.supportedReasoningEfforts.map(({ reasoningEffort }) =>
    reasoningEffort ===
    (codexDefaultReasoningEffortOverride(model.model) ?? model.defaultReasoningEffort)
      ? {
          id: reasoningEffort,
          label: reasoningEffortLabel(reasoningEffort),
          isDefault: true,
        }
      : {
          id: reasoningEffort,
          label: reasoningEffortLabel(reasoningEffort),
        },
  );
  const defaultReasoning = reasoningOptions.find((option) => option.isDefault)?.id;
  const serviceTiers =
    model.serviceTiers && model.serviceTiers.length > 0
      ? model.serviceTiers
      : (model.additionalSpeedTiers ?? []).map((id) => ({
          id,
          name: id === "fast" ? "Fast" : id,
          description: "",
        }));
  const catalogDefaultServiceTier = serviceTiers.some(
    (tier) => tier.id === model.defaultServiceTier,
  )
    ? model.defaultServiceTier
    : null;
  const defaultServiceTier = catalogDefaultServiceTier ?? DEFAULT_SERVICE_TIER_ID;
  const optionDescriptors: ProviderOptionDescriptor[] = [];

  if (reasoningOptions.length > 0) {
    optionDescriptors.push({
      id: "reasoningEffort",
      label: "Reasoning",
      type: "select",
      options: reasoningOptions,
      ...(defaultReasoning ? { currentValue: defaultReasoning } : {}),
    });
  }
  if (serviceTiers.length > 0) {
    optionDescriptors.push({
      id: "serviceTier",
      label: "Service Tier",
      type: "select",
      options: [
        {
          id: DEFAULT_SERVICE_TIER_ID,
          label: "Standard",
          ...(defaultServiceTier === DEFAULT_SERVICE_TIER_ID ? { isDefault: true } : {}),
        },
        ...serviceTiers.map((tier) => {
          const description = SERVICE_TIER_DESCRIPTIONS[tier.id] ?? tier.description;
          return {
            id: tier.id,
            label: tier.name,
            ...(description ? { description } : {}),
            ...(defaultServiceTier === tier.id ? { isDefault: true } : {}),
          };
        }),
      ],
      currentValue: defaultServiceTier,
    });
  }
  const cyberAccessPrograms = model.availableAccessPrograms?.cyber ?? [];
  if (cyberAccessPrograms.length > 0) {
    const hasStandard = cyberAccessPrograms.includes("standard");
    const defaultProgram = hasStandard ? "standard" : cyberAccessPrograms[0];
    optionDescriptors.push({
      id: "cyberAccessProgram",
      label: "Cyber Access",
      type: "select",
      // Standard stays selectable as an opt-out; Codex rejects it visibly when the login cannot use it.
      options: (hasStandard ? cyberAccessPrograms : ["standard", ...cyberAccessPrograms]).map(
        (program) => ({
          id: program,
          label: CYBER_ACCESS_PROGRAM_LABELS[program] ?? program,
          ...(program === defaultProgram ? { isDefault: true } : {}),
        }),
      ),
      ...(defaultProgram === undefined ? {} : { currentValue: defaultProgram }),
    });
  }

  return { optionDescriptors };
}
