import type { ProviderInstanceId } from "@appubot/protocol";

import { fillMessage, identityMessage, type MessageResolver } from "./messages";
import {
  isProviderInstancePickerReady,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "./providerInstances";

export function describeUnavailableInstance(
  entry: ProviderInstanceEntry,
  resolve: MessageResolver = identityMessage,
): string {
  const label = entry.displayName;
  // An unavailable instance (a driver this build lacks or the policy leaves out) says why instead.
  if ((!entry.enabled && entry.isAvailable) || entry.status === "disabled") {
    return fillMessage(resolve("{label}: Disabled in settings."), { label });
  }
  if (entry.status === "ready" && entry.isAvailable) {
    return label;
  }
  const message = entry.snapshot.message?.trim();
  if (message) {
    return fillMessage(
      resolve(
        entry.status === "error"
          ? "{label}: Unavailable. {message}"
          : entry.status === "warning"
            ? "{label}: Limited. {message}"
            : "{label}: Not ready. {message}",
      ),
      { label, message },
    );
  }
  return fillMessage(
    resolve(
      entry.status === "error"
        ? "{label}: Unavailable."
        : entry.status === "warning"
          ? "{label}: Limited."
          : "{label}: Not ready.",
    ),
    { label },
  );
}

/** One rail button: whether it can be pressed, its badge, and what it says on hover and to a screen reader. */
export function describeModelPickerSidebarItem(
  props: {
    entry: ProviderInstanceEntry;
    instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
    disabledInstanceIds?: ReadonlySet<ProviderInstanceId> | undefined;
    selectableUnavailableInstanceIds?: ReadonlySet<ProviderInstanceId> | undefined;
    getDisabledInstanceTooltip?: ((entry: ProviderInstanceEntry) => string) | undefined;
  },
  resolve: MessageResolver = identityMessage,
) {
  const isUnavailable = !isProviderInstancePickerReady(props.entry);
  const isContextDisabled = props.disabledInstanceIds?.has(props.entry.instanceId) ?? false;
  const unavailableSelectionIsReachable =
    props.selectableUnavailableInstanceIds?.has(props.entry.instanceId) ?? false;
  const isDisabled = (isUnavailable && !unavailableSelectionIsReachable) || isContextDisabled;
  const showInstanceBadge = shouldShowInstanceBadge(props.entry, props.instanceEntries);
  const tooltip = isUnavailable
    ? describeUnavailableInstance(props.entry, resolve)
    : isContextDisabled
      ? (props.getDisabledInstanceTooltip?.(props.entry) ?? props.entry.displayName)
      : props.entry.displayName;
  return {
    isUnavailable,
    isContextDisabled,
    isDisabled,
    showInstanceBadge,
    tooltip,
    ariaLabel: isUnavailable || isContextDisabled ? tooltip : props.entry.displayName,
  };
}
