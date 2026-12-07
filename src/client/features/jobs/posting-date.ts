import type { Job } from '../../types';

export const postingRanges = {
  all: 'Any date',
  known: 'All known posting dates',
  '7': 'Past 7 days',
  '30': 'Past 30 days',
  '60': 'Past 60 days',
} as const;
export type PostingRange = keyof typeof postingRanges;
export const postingRangeOrder: PostingRange[] = ['all', 'known', '7', '30', '60'];

export function originalPostingDate(job: Job) {
  const date = job.posting?.date;
  if (job.posting?.kind !== 'posted' || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
  const timestamp = Date.parse(date);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date
    ? date
    : '';
}

export function postingFilter(range: PostingRange, timezone?: string) {
  if (range === 'all') return () => true;
  if (range === 'known') return (job: Job) => Boolean(originalPostingDate(job));
  let today: string;
  try {
    const parts = new Intl.DateTimeFormat('en', {
      timeZone: timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const part = (name: Intl.DateTimeFormatPartTypes) =>
      parts.find((entry) => entry.type === name)!.value;
    today = [part('year'), part('month'), part('day')].join('-');
  } catch {
    today = new Date().toISOString().slice(0, 10);
  }
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - Number(range) + 1);
  const first = start.toISOString().slice(0, 10);
  return (job: Job) => {
    const date = originalPostingDate(job);
    return date >= first && date <= today;
  };
}
