/* Added for Luotsi on 2026-12-22: owner and assistant naming on first run and in settings. */
import { call, updateBot } from './actions';
import { getState, setState } from './store';

/** Save first-run names through the same settings and bot APIs used by the rest of the app. */
export async function savePersonalNames(preferredName: string, assistantName: string, errorTitle: string): Promise<boolean> {
  const person = preferredName.replace(/\s+/g, ' ').trim().slice(0, 60);
  const assistant = assistantName.replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!assistant) return false;
  if (getState().settings?.preferredName !== person) {
    const settings = await call('settings.update', { preferredName: person }, { errorTitle });
    if (!settings) return false;
    setState({ settings });
  }
  const first = getState().bots[0];
  if (first && first.name !== assistant && !(await updateBot(first, { name: assistant }, { errorTitle }))) return false;
  return true;
}
