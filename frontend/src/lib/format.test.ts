import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BUCKET_ORDER,
  copyText,
  dateBucket,
  downloadUrl,
  formatBytes,
  formatDateTime,
  formatTime,
  groupByBucket,
  initials,
} from './format';

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

describe('formatBytes', () => {
  it('scales bytes, kilobytes and megabytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(999)).toBe('999 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });
});

describe('timestamps', () => {
  it('treats naive backend timestamps as UTC', () => {
    const naive = formatTime('2026-11-14T09:30:00');
    const explicit = formatTime('2026-11-14T09:30:00Z');
    expect(naive).toBe(explicit);
    expect(naive).toMatch(/\d/);
  });

  it('renders a date and time together', () => {
    expect(formatDateTime('2026-11-14T09:30:00Z')).toMatch(/\d/);
  });

  it('returns an empty string for an unparseable timestamp', () => {
    expect(formatTime('not-a-date')).toBe('');
    expect(formatDateTime('')).toBe('');
  });
});

describe('dateBucket', () => {
  it('buckets relative to the start of the local day', () => {
    expect(dateBucket(ago(0))).toBe('Today');
    expect(dateBucket(ago(1))).toBe('Yesterday');
    expect(dateBucket(ago(3))).toBe('Previous 7 days');
    expect(dateBucket(ago(10))).toBe('Previous 30 days');
    expect(dateBucket(ago(60))).toBe('Older');
  });

  it('falls back to Earlier rather than throwing on bad input', () => {
    expect(dateBucket('nonsense')).toBe('Earlier');
  });
});

describe('groupByBucket', () => {
  it('groups newest first and keeps every item', () => {
    const items = [
      { id: 'old', updated_at: ago(60) },
      { id: 'today', updated_at: ago(0) },
      { id: 'week', updated_at: ago(3) },
      { id: 'today2', updated_at: ago(0) },
    ];
    const groups = groupByBucket(items);
    expect(groups.map(([label]) => label)).toEqual(['Today', 'Previous 7 days', 'Older']);
    expect(groups[0][1].map((item) => item.id)).toEqual(['today', 'today2']);
    expect(groups.flatMap(([, list]) => list)).toHaveLength(4);
  });

  it('orders every known bucket', () => {
    expect(BUCKET_ORDER).toContain('Earlier');
    expect(new Set(BUCKET_ORDER).size).toBe(BUCKET_ORDER.length);
  });
});

describe('initials', () => {
  it('uses the first two words', () => {
    expect(initials('saurabh kumar')).toBe('SK');
    expect(initials('  ada  lovelace  third ')).toBe('AL');
    expect(initials('single')).toBe('S');
  });

  it('never returns an empty avatar label', () => {
    expect(initials('')).toBe('S');
    expect(initials('   ')).toBe('S');
  });
});

describe('downloadUrl', () => {
  let clicked: HTMLAnchorElement[] = [];

  beforeEach(() => {
    clicked = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('clicks a temporary anchor with the suggested filename', () => {
    downloadUrl('/api/documents/d1/download', 'report.pdf');
    expect(clicked).toHaveLength(1);
    expect(clicked[0].getAttribute('href')).toBe('/api/documents/d1/download');
    expect(clicked[0].download).toBe('report.pdf');
    expect(clicked[0].rel).toBe('noopener');
    expect(document.querySelector('a[href="/api/documents/d1/download"]')).toBeNull();
  });

  it('omits the download attribute when no filename is given', () => {
    downloadUrl('/api/files/f1/download');
    expect(clicked[0].download).toBe('');
  });
});

describe('copyText', () => {
  it('reports success', async () => {
    const writeText = vi.mocked(navigator.clipboard.writeText);
    writeText.mockResolvedValue(undefined);
    await expect(copyText('hello')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('hello');
  });

  it('reports failure instead of throwing when the clipboard is blocked', async () => {
    vi.mocked(navigator.clipboard.writeText).mockRejectedValue(new Error('denied'));
    await expect(copyText('hello')).resolves.toBe(false);
  });
});