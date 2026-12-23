/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * Typing a command that starts another coding agent (Luotsi's CLI, Claude Code, Codex, Gemini, Cursor's agent…) asks:
 * a model that retypes such a command it saw on screen would start an agent nobody asked for. One that also switches
 * the new agent's own checks off is refused. Read where a command starts, through wrappers and package runners
 * (`npx @openai/codex`), inside `bash -c "…"` and substitutions.
 */
import { commandWords } from './deny';

export type LaunchVerdict = 'deny' | 'confirm';

const AGENTS = new Set(['appubot', 'claude', 'codex', 'cursor-agent', 'gemini', 'opencode', 'grok', 'copilot', 'aider', 'goose', 'amp', 'qwen', 'crush', 'droid', 'cline', 'auggie', 'kiro-cli', 'qodo']);
/** Packages that install those agents, as package runners name them. */
const PACKAGES = new Set([
  '@anthropic-ai/claude-code', '@openai/codex', '@google/gemini-cli', 'opencode-ai', '@github/copilot', 'aider-chat', '@sourcegraph/amp', '@qwen-code/qwen-code', '@charmland/crush',
  '@factory/cli', 'cline', '@augmentcode/auggie',
]);
const RUNNERS = new Set(['npx', 'bunx', 'pnpx', 'uvx', 'dlx']);
const RUNNER_PAIRS = new Set(['pnpm dlx', 'npm exec', 'yarn dlx', 'pipx run', 'uv run', 'bun x', 'deno run']);
const WRAPPERS = new Set(['env', 'command', 'exec', 'nohup', 'time', 'nice', 'caffeinate', 'xargs', 'setsid', 'stdbuf', 'timeout', 'sudo', 'doas']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'cmd', 'powershell', 'pwsh']);

/** Flags that switch an agent's own approvals or sandbox off. */
const CHECKS_OFF = [
  /^--dangerously-skip-permissions$/, /^--allow-dangerously-skip-permissions$/, /^--dangerously-bypass-approvals-and-sandbox$/, /^--dangerously-allow-all$/, /^--yolo$/,
  /^--permission-mode=bypasspermissions$/i, /^--approval-mode=yolo$/i, /^--ask-for-approval=never$/, /^--sandbox=danger-full-access$/, /^--allow-all-tools$/, /^--allow-all-paths$/,
  /^--yes-always$/, /^--auto-approve$/, /^--no-confirm(?:ations?)?$/, /^--skip-permissions(?:-unsafe)?$/, /^--trust-all-tools$/,
];
/** The same as a flag and its value, written apart. */
const CHECKS_OFF_PAIRS: readonly [RegExp, RegExp][] = [
  [/^--permission-mode$/, /^bypasspermissions$/i], [/^--approval-mode$/, /^yolo$/i], [/^(?:--ask-for-approval|-a)$/, /^never$/], [/^(?:--sandbox|-s)$/, /^danger-full-access$/],
];
/** Short flags that mean "approve everything" for these agents only. */
const SHORT_OFF: Readonly<Record<string, RegExp>> = { gemini: /^-y$/, qwen: /^-y$/, 'cursor-agent': /^(?:-f|--force)$/, amp: /^-x$/ };

const base = (w: string) => (w.split(/[\\/]/).pop() ?? '').replace(/\.(?:exe|cmd|ps1)$/i, '');

function agentAt(words: string[]): { name: string; args: string[] } | undefined {
  let i = 0;
  while (i < words.length) {
    const w = words[i]!;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || WRAPPERS.has(base(w))) { i++; while (i < words.length && words[i]!.startsWith('-')) i++; continue; }
    break;
  }
  let head = words[i];
  if (head === undefined) return undefined;
  const pair = `${base(head)} ${words[i + 1] ?? ''}`;
  if (RUNNERS.has(base(head)) || RUNNER_PAIRS.has(pair)) {
    i += RUNNER_PAIRS.has(pair) ? 2 : 1;
    while (i < words.length && words[i]!.startsWith('-')) i++;
    head = words[i];
    if (head === undefined) return undefined;
    const pkg = head.startsWith('@') ? head.replace(/^(@[^/]+\/[^@]+)@.*$/, '$1') : head.replace(/@.*$/, '');
    if (PACKAGES.has(pkg) || AGENTS.has(base(pkg))) return { name: AGENTS.has(base(pkg)) ? base(pkg) : pkg, args: words.slice(i + 1) };
    return undefined;
  }
  const name = base(head);
  return AGENTS.has(name) ? { name, args: words.slice(i + 1) } : undefined;
}

function checksOff(name: string, args: string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (CHECKS_OFF.some((rx) => rx.test(a))) return true;
    if (CHECKS_OFF_PAIRS.some(([flag, value]) => flag.test(a) && value.test(args[i + 1] ?? ''))) return true;
    if (SHORT_OFF[name]?.test(a)) return true;
  }
  return false;
}

/** 'deny' when the text starts an agent with its checks off, 'confirm' when it starts one at all, else undefined. */
export function selfLaunch(text: string): LaunchVerdict | undefined {
  let found: LaunchVerdict | undefined;
  const look = (t: string, depth: number) => {
    for (const words of commandWords(t, false)) {
      const parts = words.flatMap((w) => w.split(/\s+/)).filter(Boolean);
      const agent = agentAt(parts);
      if (agent) {
        if (checksOff(agent.name, agent.args)) { found = 'deny'; return; }
        found = 'confirm';
      }
      // a script handed to a shell: bash -c "claude --yolo"
      if (depth < 2 && SHELLS.has(base(words[0] ?? '').toLowerCase())) for (const w of words.slice(1)) if (/\s/.test(w)) look(w, depth + 1);
      if (found === 'deny') return;
    }
  };
  look(text, 0);
  return found;
}
