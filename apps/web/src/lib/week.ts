/**
 * Local midnight on the Sunday that starts `date`'s week.
 *
 * Every calendar in the web app starts its weeks on Sunday, so they all get the
 * start of a week from here.
 */
export function startOfWeek(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - d.getDay());
  return d;
}
