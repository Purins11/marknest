import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dateSpan, localDate, localDateTime } from '../src/lib/dates';

describe('dates on this device’s calendar', () => {
  let tz: string | undefined;
  beforeAll(() => {
    tz = process.env.TZ;
    process.env.TZ = 'Asia/Tokyo';
  });
  afterAll(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });

  it('just after midnight in Tokyo is that day, not the UTC day before', () => {
    // 00:05 on 30 December in Tokyo is 15:05 on the 29th in UTC.
    expect(localDate('2026-12-29T15:05:00.000Z')).toBe('2026-12-30');
    expect(localDateTime('2026-12-29T15:05:00.000Z')).toBe('2026-12-30 00:05');
    // A minute before midnight there stays the 29th.
    expect(localDate('2026-12-29T14:59:00.000Z')).toBe('2026-12-29');
  });

  it('a time written with an offset reads the same', () => {
    expect(localDate('2026-12-30T00:05:00+09:00')).toBe('2026-12-30');
    expect(localDateTime('2026-12-29T10:05:00-05:00')).toBe('2026-12-30 00:05');
  });

  it('a missing or broken time gives no date (no error)', () => {
    for (const bad of [undefined, null, '', 'yesterday', '1', '2026-12-30', '2026-13-45T99:99:00Z', 42, {}]) {
      expect(localDate(bad)).toBeNull();
      expect(localDateTime(bad)).toBeNull();
    }
  });

  it('several times: one day, or the first and the last; unreadable ones left out', () => {
    expect(dateSpan(['2026-12-29T15:05:00.000Z', '2026-12-30T03:00:00.000Z'])).toBe('2026-12-30');
    expect(dateSpan(['2027-01-15T01:00:00.000Z', 'bad', '2026-12-29T15:05:00.000Z'])).toBe('2026-12-30 – 2027-01-15');
    expect(dateSpan(['bad'])).toBeNull();
    expect(dateSpan([])).toBeNull();
  });
});
