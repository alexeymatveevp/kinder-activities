// The jobs that run inside the API process. Add a job to JOBS and it runs once
// shortly after the API starts and then again every `everyMs`.
//
// The server restarts the API every morning at 06:00, so every job also runs
// at least once a day without anything being set up on the server. Set
// KINDER_JOBS=off in the environment to run none (for a local API that points
// at a database you want left alone).

import process from 'node:process';
import { housekeepEvents } from './housekeeping.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 30 * 1000;

const JOBS = [
  {
    name: 'housekeeping of past events',
    everyMs: DAY_MS,
    run: () => housekeepEvents({ apply: true }),
  },
];

export function startJobs() {
  if (process.env.KINDER_JOBS === 'off') {
    console.log('Jobs are off (KINDER_JOBS=off).');
    return;
  }
  for (const job of JOBS) {
    const tick = async () => {
      try {
        await job.run();
      } catch (error) {
        // A failing job must never take the API down.
        console.error(`Job "${job.name}" failed:`, error);
      }
    };
    // unref: waiting for a job must not keep a stopping API alive.
    setTimeout(tick, FIRST_RUN_DELAY_MS).unref();
    setInterval(tick, job.everyMs).unref();
  }
  console.log(`Jobs scheduled: ${JOBS.map((job) => job.name).join(', ')}.`);
}
