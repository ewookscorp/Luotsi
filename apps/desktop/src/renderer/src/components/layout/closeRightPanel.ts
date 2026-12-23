import { setState } from '../../lib/store';

/** Close the side panel; focus that was inside it goes back to the button that opens it again (the bot in the chat's header). */
export function closeRightPanel(): void {
  const inside = !!document.activeElement?.closest('.app-panel');
  setState({ rightOpen: false });
  if (inside) requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-panel-toggle]')?.focus());
}
