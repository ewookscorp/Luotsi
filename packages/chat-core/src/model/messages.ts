/**
 * How the picker logic words what it shows. Every function that produces a shown string takes a `resolve`: the app's
 * translator from the English string to the shown one. Without one the English stands.
 */
export type MessageResolver = (message: string) => string;

export const identityMessage: MessageResolver = (message) => message;

/** Fills the `{name}` placeholders of an already resolved message. */
export function fillMessage(
  message: string,
  values: Readonly<Record<string, string | number>>,
): string {
  return message.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : placeholder,
  );
}
