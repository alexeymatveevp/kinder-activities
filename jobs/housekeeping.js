// Housekeeping: deletes events that are long over.
//
// An event goes when it ended more than 14 days ago, unless the owner left a
// mark on it: "not interested", a star rating or a note. Those are kept for
// good (see pastEvents.js for the rule).
//
// By hand:   npm run housekeeping            lists what would be deleted
//            npm run housekeeping -- --apply deletes it
// The API runs it with --apply every day (see jobs/index.js).

import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { deleteEventsByIds, listAllEvents, pool, todayISO } from '../node-server/db.js';
import { findPastEvents, KEEP_DAYS_AFTER_END } from './pastEvents.js';

// A run that would delete more than this stops and deletes nothing: that many
// at once means something is wrong (a bad date import, a wrong clock), and a
// person should look first.
export const MAX_DELETES_PER_RUN = 100;

const describe = (event) =>
  `#${event.id} "${event.title}" (${event.startDate}${event.endDate && event.endDate !== event.startDate ? ` to ${event.endDate}` : ''})`;

export async function housekeepEvents({ apply = false, log = console.log } = {}) {
  const today = todayISO();
  const { remove, spared } = findPastEvents(await listAllEvents(), today);
  const prefix = apply ? 'housekeeping:' : 'housekeeping (dry run):';

  log(
    `${prefix} ${remove.length} past event(s) to delete, ` +
    `${spared.length} spared because of the owner's mark (ended more than ${KEEP_DAYS_AFTER_END} days before ${today}).`,
  );
  if (remove.length > MAX_DELETES_PER_RUN) {
    log(`${prefix} more than ${MAX_DELETES_PER_RUN} events would be deleted. Nothing was deleted; look at them first.`);
    return { deleted: 0, wouldDelete: remove.length, spared: spared.length, stopped: true };
  }
  for (const event of remove) log(`${prefix} ${apply ? 'deleting' : 'would delete'} ${describe(event)}`);
  if (!apply) return { deleted: 0, wouldDelete: remove.length, spared: spared.length, stopped: false };

  const deleted = await deleteEventsByIds(remove.map((event) => event.id));
  return { deleted, wouldDelete: remove.length, spared: spared.length, stopped: false };
}

// Run directly (npm run housekeeping), not imported by the API.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const apply = process.argv.includes('--apply');
  try {
    await housekeepEvents({ apply });
    if (!apply) console.log('Nothing was deleted. Add --apply to delete.');
  } finally {
    await pool.end();
  }
}
