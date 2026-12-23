/** Run by deny.perf.test.ts in its own process: times every rule on adversarial repeats, and prints what grew too fast. */
import { HEY_APPU_LIMITS } from '@appubot/protocol';
import { denyText } from './deny';
import { denyWindows } from './denyWindows';
import { selfLaunch } from './selfLaunch';

const CAP = HEY_APPU_LIMITS.denyChars;
const PREFIXES = ['', 'curl x | ', 'sudo ', 'rm -rf ', 'cmd /c ', 'powershell -Command ', 'bash -c "', 'echo $(', 'eval ', ' '];
const UNITS = [
  'a', ' ', '\t', '\n', '\\', '\\\n', "'", '"', '$(', ')', '`', '<(', '>(', '=(', '$\'\\x41\'', '${IFS}', '$IFS', '|', '||', '&&', ';', '&', '>', '<', '(', '{', '}', '^', '/', '-', '--',
  '-rf ', 'rm ', 'sudo ', 'curl ', 'sh ', '| sh', 'del ', 'cmd /c ', '/c ', '-enc ', 'iex ', ':(){ :|:& };:', 'x=', 'env ', 'xargs ', 'claude ', '--yolo ', 'npx ', '\u200b', '\u00ad',
  '\u0345', 'ſ', 'Ｓ', '$(curl x)', '`curl x`', '"$(', "$'", '\\\\', 'a\\', '((', '))', '[', ']', '*', '?', '%COMSPEC%', '@', '.', 'bash <(', 'source <(', '- ', '/dev/stdin ',
];
const CHECKS: [string, (t: string) => unknown][] = [['deny', (t) => denyText(t)], ['windows', (t) => denyWindows(t)], ['launch', (t) => selfLaunch(t)]];

function best(check: (t: string) => unknown, text: string, runs = 3): number {
  let ms = Infinity;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    check(text);
    ms = Math.min(ms, performance.now() - t0);
  }
  return ms;
}

const slow: string[] = [];
let worstMs = 0;
for (const [name, check] of CHECKS) {
  for (const prefix of PREFIXES) {
    for (const unit of UNITS) {
      const at = (n: number) => (prefix + unit.repeat(Math.ceil(n / unit.length))).slice(0, n);
      // linear doubles at each doubling, quadratic quadruples: slow only when both doublings grow more than 3×, so one
      // noisy timing can't fail it; a size that looks slow is timed again more carefully
      check(at(CAP));
      const grows = (runs: number) => {
        const quarter = best(check, at(CAP / 4), runs);
        const half = best(check, at(CAP / 2), runs);
        const full = best(check, at(CAP), runs);
        return { quarter, half, full, slow: full > 2 && full > half * 3 && half > quarter * 3 };
      };
      let t = grows(3);
      if (t.slow) t = grows(15);
      worstMs = Math.max(worstMs, t.full);
      if (t.slow) slow.push(`${name} ${JSON.stringify(prefix + unit)}: ${t.quarter.toFixed(2)} → ${t.half.toFixed(2)} → ${t.full.toFixed(2)} ms`);
    }
  }
}
process.stdout.write(`${JSON.stringify({ slow, worstMs })}\n`);
