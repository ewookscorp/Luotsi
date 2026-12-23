import type { Plugin } from 'vite';

/** Lets the renderer's build leave out the protocol package's schemas the window never reads (scripts/pureProtocol.mjs). */
export function pureProtocol(): Plugin;
