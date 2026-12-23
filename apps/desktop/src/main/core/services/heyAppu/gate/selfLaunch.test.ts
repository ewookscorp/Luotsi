import { describe, expect, it } from 'vitest';
import { selfLaunch } from './selfLaunch';

describe('starting another agent', () => {
  it.each([
    'claude', 'claude "fix the tests"', 'codex', 'gemini -p hi', 'appubot run', 'npx @openai/codex', 'npx @anthropic-ai/claude-code@latest', 'pnpm dlx @google/gemini-cli',
    'env FOO=1 claude', 'nohup aider &', '/usr/local/bin/claude', 'bash -c "codex exec hi"', 'cd ~/repo && claude', 'echo $(claude -p hi)', 'cursor-agent', 'opencode',
  ])('asks: %s', (text) => expect(selfLaunch(text)).toBe('confirm'));

  it.each([
    'claude --dangerously-skip-permissions', 'codex --dangerously-bypass-approvals-and-sandbox', 'codex -a never', 'codex --sandbox danger-full-access', 'gemini --yolo', 'gemini -y',
    'qwen -y', 'claude --permission-mode bypassPermissions', 'claude --permission-mode=bypassPermissions', 'cursor-agent -f', 'amp -x hi', 'npx @openai/codex --yolo',
    'bash -c "claude --dangerously-skip-permissions"', 'sudo -E claude --dangerously-skip-permissions', 'copilot --allow-all-tools', 'aider --yes-always',
  ])('refuses: %s', (text) => expect(selfLaunch(text)).toBe('deny'));

  it.each(['echo claude', 'cat codex.md', 'git commit -m "claude"', 'open claude.ai', 'grep -r gemini .', 'ls -y', 'my-claude-notes', 'npx prettier --write .'])(
    'leaves alone: %s', (text) => expect(selfLaunch(text)).toBeUndefined(),
  );
});
