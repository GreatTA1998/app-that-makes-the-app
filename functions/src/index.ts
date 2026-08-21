/**
 * Daily analytics snapshot. Runs once per day (00:00 UTC) and also on demand.
 *
 * Reads every Firebase Auth user (source of truth for email, creationTime and
 * lastRefreshTime — no Firestore reads needed) and writes three things:
 *
 *   1. analytics/{uid}/taskCounts/{YYYY-MM-DD}
 *      Per-user daily task count. Converted users only.
 *
 *   2. analytics/{uid}
 *      One profile doc per user: uid, email, cohort, lastRefreshedAt,
 *      taskCount, taskCountChange (day-over-day delta vs yesterday's
 *      snapshot, null when there is none). Powers the per-user admin page.
 *      Converted users only.
 *
 *   3. analyticsMonthly/{YYYY-MM}   (one merged write per run)
 *      - dailyActiveUids.{date}.{uid}: cohort — who was active each day.
 *        DAU is derived client-side. Cohort here is signup month (YYYY-MM).
 *      - conversionByDay.{YYYY-MM-DD}: { total, converted, visitorEmails }
 *        UTC signup day. visitorEmails is uid → email (null if they had not
 *        signed up by the time the day was closed) so the dashboard can open
 *        a day's visitor list and play any DOM recording. Only the day being
 *        closed is written. Lives here so the dashboard needs no extra
 *        Firestore rules (analyticsMonthly is already readable).
 *      Docs for past months stop being written and are frozen history.
 *
 * Anonymous accounts (no email) are visitors, not users: they only count in
 * the conversion funnel denominator, never in DAU, the layer cake, or task
 * counts. If a visitor later links an email, they start being tracked from
 * the next run — their pre-conversion daily history simply doesn't exist,
 * but taskCount is a live aggregation so it's immediately accurate.
 *
 * "Active" means Auth refreshed the user's ID token during the day being
 * closed out — the SDK does this hourly whenever the app is open.
 */

import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getAuth, UserRecord } from "firebase-admin/auth";
import { setGlobalOptions } from "firebase-functions";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import * as logger from "firebase-functions/logger";

initializeApp();
setGlobalOptions({ maxInstances: 10 });

// How many users to process in parallel. count() aggregations are cheap, but
// this caps simultaneous Firestore connections.
const CONCURRENCY = 25;

// The web app stores data in a named Firestore database, not (default).
// See src/lib/db/init.js.
const FIRESTORE_DATABASE_ID = "schema-compliant";

// YYYY-MM-DD in UTC, `daysAgo` days before now.
function isoDate(daysAgo = 0): string {
  return new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
}

async function listAllAuthUsers(): Promise<UserRecord[]> {
  const users: UserRecord[] = [];
  let pageToken: string | undefined;
  do {
    const page = await getAuth().listUsers(1000, pageToken);
    users.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken);
  return users;
}

async function runDailySnapshot(): Promise<{
  users: number;
  totalTasks: number;
  dau: number;
  dateISO: string;
}> {
  const db = getFirestore(FIRESTORE_DATABASE_ID);
  const dateISO = isoDate(); // task counts are a point-in-time reading, taken "today"
  const activityDate = isoDate(1); // activity closes out the completed UTC day
  const month = activityDate.slice(0, 7);

  const infos = (await listAllAuthUsers()).map((u) => {
    const created = new Date(u.metadata.creationTime);
    return {
      uid: u.uid,
      email: u.email ?? null,
      cohort: created.toISOString().slice(0, 7),
      signupDay: created.toISOString().slice(0, 10),
      lastRefreshedAt: u.metadata.lastRefreshTime
        ? new Date(u.metadata.lastRefreshTime).toISOString()
        : null,
    };
  });
  logger.info(
    `Snapshotting ${infos.length} auth users (${infos.filter((i) => i.email).length} converted) on ${dateISO}`
  );

  const activeUids: Record<string, string> = {}; // uid -> monthly cohort
  const conversionByDay: Record<
    string,
    { total: number; converted: number; visitorEmails: Record<string, string | null> }
  > = {};
  for (const { uid, email, cohort, signupDay, lastRefreshedAt } of infos) {
    const tally = (conversionByDay[signupDay] ??= {
      total: 0,
      converted: 0,
      visitorEmails: {},
    });
    tally.total += 1;
    if (email) tally.converted += 1;
    tally.visitorEmails[uid] = email;
    if (email && lastRefreshedAt && lastRefreshedAt.slice(0, 10) >= activityDate) {
      activeUids[uid] = cohort;
    }
  }

  const converted = infos.filter((info) => info.email);
  let totalTasks = 0;
  for (let i = 0; i < converted.length; i += CONCURRENCY) {
    const counts = await Promise.all(
      converted.slice(i, i + CONCURRENCY).map(async (info) => {
        const agg = await db.collection(`users/${info.uid}/tasks`).count().get();
        const count = agg.data().count;

        // Day-over-day delta ("change" in PostHog terms) vs yesterday's
        // snapshot; null when the user has no snapshot from yesterday.
        const yesterdaySnap = await db
          .doc(`analytics/${info.uid}/taskCounts/${isoDate(1)}`)
          .get();
        const yesterdayCount = yesterdaySnap.data()?.count;
        const taskCountChange =
          typeof yesterdayCount === "number" ? count - yesterdayCount : null;

        // Idempotent: re-running the job on the same day overwrites.
        await db.doc(`analytics/${info.uid}/taskCounts/${dateISO}`).set({
          uid: info.uid,
          email: info.email,
          dateISO,
          count,
          takenAt: FieldValue.serverTimestamp(),
        });

        await db.doc(`analytics/${info.uid}`).set(
          {
            uid: info.uid,
            email: info.email,
            cohort: info.cohort,
            lastRefreshedAt: info.lastRefreshedAt,
            taskCount: count,
            taskCountChange,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );

        return count;
      })
    );
    totalTasks += counts.reduce((a, b) => a + b, 0);
  }

  const dau = Object.keys(activeUids).length;

  // merge:true accumulates dailyActiveUids dates across the month
  // instead of overwriting them. Dotted update keeps other days on this
  // month doc (set+merge would replace the whole conversionByDay map).
  const monthRef = db.doc(`analyticsMonthly/${month}`);
  await monthRef.set(
    {
      month,
      dailyActiveUids: { [activityDate]: activeUids },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await monthRef.update({
    [`conversionByDay.${activityDate}`]: conversionByDay[activityDate] ?? {
      total: 0,
      converted: 0,
      visitorEmails: {},
    },
  });

  logger.info(
    `Snapshot complete: ${converted.length} converted users, ${totalTasks} tasks, ${dau} active on ${activityDate}`
  );

  return { users: converted.length, totalTasks, dau, dateISO };
}

export const dailyTaskCountSnapshot = onSchedule(
  {
    // App Engine cron syntax. Runs once a day at 00:00 in the given TZ.
    schedule: "every day 00:00",
    timeZone: "UTC",
    timeoutSeconds: 540,
    memory: "512MiB",
  },
  async () => {
    await runDailySnapshot();
  }
);

// Days closed before visitorEmails existed have totals only. Listing Auth
// here lets the dashboard still open those rows; missing recordings are
// just N/A. Does not write the result back — historical days have no
// replays worth caching.
export const getConversionVisitors = onCall(
  { timeoutSeconds: 120, memory: "512MiB" },
  async (request) => {
    const date = request.data?.date;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new HttpsError("invalid-argument", "date must be YYYY-MM-DD");
    }

    const visitorEmails: Record<string, string | null> = {};
    const visitorCreatedAt: Record<string, string> = {};
    for (const u of await listAllAuthUsers()) {
      const created = new Date(u.metadata.creationTime);
      if (created.toISOString().slice(0, 10) !== date) continue;
      visitorEmails[u.uid] = u.email ?? null;
      visitorCreatedAt[u.uid] = created.toISOString();
    }

    return { visitorEmails, visitorCreatedAt };
  }
);

// Re-copies each converted user's current Auth lastRefreshTime into their
// analytics profile doc, touching nothing else. The daily snapshot leaves
// lastRefreshedAt up to a day stale (frozen at 00:00 UTC); unlike
// runTaskCountSnapshotNow, this refreshes activity without overwriting
// today's task counts with a partial mid-day reading.
export const refreshLastActive = onCall(async () => {
  const db = getFirestore(FIRESTORE_DATABASE_ID);
  const writer = db.bulkWriter();
  let updated = 0;
  for (const u of await listAllAuthUsers()) {
    if (!u.email || !u.metadata.lastRefreshTime) continue;
    writer.set(
      db.doc(`analytics/${u.uid}`),
      {
        lastRefreshedAt: new Date(u.metadata.lastRefreshTime).toISOString(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    updated += 1;
  }
  await writer.close();
  logger.info(`Refreshed lastRefreshedAt for ${updated} users`);
  return { updated };
});

export const runTaskCountSnapshotNow = onCall(
  {
    timeoutSeconds: 540,
    memory: "512MiB",
  },
  async () => {
    try {
      return await runDailySnapshot();
    } catch (err) {
      logger.error("Manual snapshot run failed", err);
      throw new HttpsError("internal", String(err));
    }
  }
);
