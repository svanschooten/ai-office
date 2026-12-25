import { describe, expect, it } from 'vitest';
import type { Person } from '@/office/model';
import type { Place } from '@/office/seats';
import { nextStep, placesOf, startOf } from '@/office/whereabouts';

const place = (x: number): Place => ({ x, y: 1, kind: 'worker', facing: 'se', seated: true });
const person = (id: string, status = 'idle'): Person =>
  ({ id, name: id, role: 'worker', position: 'coder', status, waitReason: undefined }) as Person;
const places = [place(0), place(1), place(2)];
const table = [place(10), place(11), place(12)];
const placed = new Map([['a', 2], ['b', 0], ['c', 1]]);
const where = (people: Person[], team: Person[], at: readonly Place[]) =>
  Object.fromEntries(placesOf(people, team, { placed, places, table: at }).map(p => [p.person.id, p.place]));

describe('the place of each', () => {
  const [a, b, c] = [person('a'), person('b', 'hired'), person('c', 'working')];

  it('is their own, unless the team meets', () => {
    expect(where([a, b, c], [a, b, c], [])).toEqual({ a: places[2], b: places[0], c: places[1] });
  });

  it('is at the table for who is free while the team meets', () => {
    expect(where([a, b, c], [a, b, c], table)).toEqual({ a: table[2], b: table[0], c: places[1] });
  });

  it('stays the same at the table when someone takes a break', () => {
    expect(where([a], [a, b, c], table)).toEqual({ a: table[2] });
  });

  it('is their own when the table is full', () => {
    expect(where([a], [a, b, c], table.slice(0, 2))).toEqual({ a: places[2] });
  });

  it('leaves out who has none', () => {
    expect(where([person('d'), a], [person('d'), a], table)).toEqual({ a: table[0] });
  });
});

describe('where someone new starts', () => {
  const here = place(1);
  const door = { x: 5, y: 5 };

  it('is at the elevator, or at their place when nobody walks in', () => {
    expect(startOf(here, undefined, door)).toBe(door);
    expect(startOf(here, undefined, undefined)).toBe(here);
  });

  it('is where they were when the floor got another map', () => {
    const before = { x: 3, y: 3 };
    expect(startOf(here, before, door)).toBe(before);
    expect(startOf(here, { x: here.x, y: here.y }, door)).toBe(here);
  });
});

describe('what someone does to be at their place', () => {
  const [here, there] = [place(1), place(2)];
  const step = (to: 'place' | 'out' | 'visit' | undefined, next = here, still = false, at = to ? { x: 9, y: 9 } : here) =>
    nextStep({ place: here, at, trip: to && { to } }, next, still);

  it('stays there, or walks to another', () => {
    expect(step(undefined)).toBe('settle');
    expect(step(undefined, there)).toBe('walk');
    expect(step(undefined, here, false, { x: 9, y: 9 } as Place)).toBe('walk');
  });

  it('walks on, turns to another place, and comes back when they were leaving', () => {
    expect(step('place')).toBe('go on');
    expect(step('place', there)).toBe('walk');
    expect(step('out')).toBe('walk');
  });

  it('ends a visit first', () => {
    expect(step('visit')).toBe('go on');
    expect(step('visit', there)).toBe('go on');
  });

  it('is there at once when nobody walks', () => {
    expect(step('visit', there, true)).toBe('settle');
    expect(step('out', here, true)).toBe('settle');
  });
});
