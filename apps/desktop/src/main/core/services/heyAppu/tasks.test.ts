import { describe, expect, it } from 'vitest';
import { TaskList, nextTaskId } from './tasks';

describe('the task list', () => {
  it('keeps one task active and counts ids up for the app\'s lifetime', () => {
    const a = new TaskList();
    const first = a.add('Book a flight', 'person');
    const second = a.add('Find a hotel', 'model');
    expect(first.state).toBe('active');
    expect(second.state).toBe('queued');
    expect(second.id).toBe(first.id + 1);
    const b = new TaskList();
    expect(b.add('Again', 'person').id).toBeGreaterThan(second.id);
    expect(nextTaskId()).toBeGreaterThan(second.id + 1);
  });

  it('activates, finishes and stops tasks, and refuses unknown or finished ids', () => {
    let id = 100;
    const t = new TaskList(() => ++id);
    t.add('one', 'person');
    t.add('two', 'model');
    expect(t.apply({ verb: 'task', op: 'activate', id: 102 })).toBeUndefined();
    expect(t.get(101)?.state).toBe('queued');
    expect(t.apply({ verb: 'task', op: 'done', id: 102 })).toBeUndefined();
    expect(t.apply({ verb: 'task', op: 'activate', id: 102 })).toMatch(/no open task 102/);
    expect(t.apply({ verb: 'task', op: 'done', id: 7 })).toMatch(/no open task 7/);
    expect(t.apply({ verb: 'task', op: 'done' })).toMatch(/needs a task id/);
    expect(t.apply({ verb: 'task', op: 'add', text: '  ' })).toMatch(/needs its text/);
    expect(t.apply({ verb: 'task', op: 'add', text: 'three' })).toBeUndefined();
    t.stop();
    expect(t.list().map((x) => x.state)).toEqual(['stopped', 'done', 'stopped']);
    expect(t.summary()).toBe('');
  });

  it('keeps notes with the active task, on one plain line each', () => {
    const t = new TaskList();
    t.note('before any task');
    const task = t.add('Pay the bill', 'person');
    t.apply({ verb: 'note', text: 'amount is\n  ₹1,200' });
    expect(t.get(task.id)?.notes).toEqual(['amount is ₹1,200']);
    expect(t.notes()).toEqual(['amount is ₹1,200', 'before any task']);
    expect(t.summary()).toBe(`#${task.id} [active] Pay the bill`);
  });

  it('keeps the newest fifty', () => {
    const t = new TaskList();
    for (let i = 0; i < 60; i++) { const x = t.add(`t${i}`, 'person'); t.done(x.id); }
    expect(t.list()).toHaveLength(50);
    expect(t.list()[49]?.title).toBe('t59');
  });
});
