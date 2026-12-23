import { describe, expect, it } from 'vitest';
import { DEMO_JOBS, DEMO_TYPED_REPLY, demoGreeting, demoJobFor, demoTimeline, jobsLeft } from './demoScript';

describe('the demo bot', () => {
  it('says it is a demo from its first words, names this computer, and says so again for anything typed', () => {
    expect(demoGreeting('Mac').join(' ')).toMatch(/demo bot/i);
    expect(demoGreeting('PC')[0]).toContain('leaves this PC');
    expect(DEMO_TYPED_REPLY.join(' ')).toMatch(/demo/i);
  });
  it('has three jobs, one per screen, each with status lines and a reply', () => {
    expect(DEMO_JOBS.map((j) => j.screen)).toEqual(['research', 'form', 'routine']);
    for (const j of DEMO_JOBS) {
      expect(j.steps.length).toBeGreaterThanOrEqual(3);
      expect(j.reply.length).toBeGreaterThan(0);
    }
  });
  it('knows a job by its words (clicked or typed, any case), and nothing else', () => {
    expect(demoJobFor(DEMO_JOBS[0]!.ask)?.id).toBe('research');
    expect(demoJobFor(`  ${DEMO_JOBS[1]!.ask.toUpperCase()} `)?.id).toBe('form');
    expect(demoJobFor('book me a flight')).toBeNull();
  });
  it('plays each job in order and replies within a few seconds', () => {
    for (const j of DEMO_JOBS) {
      const t = demoTimeline(j);
      expect(t.steps).toEqual([...t.steps].sort((a, b) => a - b));
      expect(t.reply).toBeGreaterThan(t.steps[t.steps.length - 1]!);
      expect(t.reply).toBeLessThan(10_000);
    }
  });
  it('offers each job once', () => {
    expect(jobsLeft([]).length).toBe(3);
    expect(jobsLeft(['research', 'form']).map((j) => j.id)).toEqual(['routine']);
  });
});
