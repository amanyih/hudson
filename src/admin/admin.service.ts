import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NOTIFICATION_GROUPS } from '../notification/notification-groups';
import { recentHalfLifeDays } from '../stats/key-stats.service';
import { grandPrixTime } from '../grand-prix/grand-prix.service';
import { reminderHour } from '../reminder/reminder.service';
import { MIN_GROUP, num, safe, share } from './privacy';

const DAY = 86_400_000;
const CACHE_MS = 60_000;

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const startOfUtcDay = (d = new Date()) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/**
 * Every place someone shows up as active: a saved test, a race, a daily, a
 * test in the extension. One row per person per UTC day.
 */
const activity = (since: Date) => Prisma.sql`
  SELECT "userId" AS u, "createdAt"::date AS d FROM "Result" WHERE "createdAt" >= ${since}
  UNION
  SELECT rr."userId", COALESCE(r."startedAt", r."createdAt")::date
    FROM "RaceResult" rr JOIN "Race" r ON r.id = rr."raceId"
    WHERE COALESCE(r."startedAt", r."createdAt") >= ${since}
  UNION
  SELECT "userId", "typedAt"::date FROM "ExtensionResult" WHERE "typedAt" >= ${since}
  UNION
  SELECT "userId", "createdAt"::date FROM "DailyPlay" WHERE "createdAt" >= ${since}`;

/**
 * Admin insights: aggregates only. Nothing here returns a person, an
 * email, a username or anything typed; groups under five are hidden.
 */
@Injectable()
export class AdminService {
  constructor(private readonly prisma: PrismaService) {}

  private cache = new Map<string, { at: number; value: unknown }>();

  /** Short cache: these queries scan, and the numbers move slowly. */
  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T;
    const value = await load();
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  clearCache() {
    this.cache.clear();
  }

  // ------------------------------------------------------------- overview

  overview(now = new Date()) {
    return this.cached('overview', async () => {
      const today = startOfUtcDay(now);
      const since = new Date(today.getTime() - 30 * DAY);
      const weekAgo = new Date(today.getTime() - 6 * DAY);
      const twoWeeksAgo = new Date(today.getTime() - 13 * DAY);

      const [people] = await this.prisma.$queryRaw<
        {
          accounts: bigint;
          guests: bigint;
          verified: bigint;
          new_week: bigint;
          new_prev: bigint;
        }[]
      >`
        SELECT
          count(*) FILTER (WHERE NOT "isGuest") AS accounts,
          count(*) FILTER (WHERE "isGuest") AS guests,
          count(*) FILTER (WHERE NOT "isGuest" AND verified) AS verified,
          count(*) FILTER (WHERE NOT "isGuest" AND "createdAt" >= ${weekAgo}) AS new_week,
          count(*) FILTER (WHERE NOT "isGuest" AND "createdAt" >= ${twoWeeksAgo} AND "createdAt" < ${weekAgo}) AS new_prev
        FROM "User"`;

      const series = await this.prisma.$queryRaw<
        {
          day: Date;
          active: bigint;
          active_accounts: bigint;
          tests: bigint;
          races: bigint;
          signups: bigint;
        }[]
      >`
        WITH act AS (${activity(since)}),
        days AS (SELECT generate_series(${since}::date, ${today}::date, '1 day')::date AS day)
        SELECT days.day,
          (SELECT count(DISTINCT a.u) FROM act a WHERE a.d = days.day) AS active,
          (SELECT count(DISTINCT a.u) FROM act a JOIN "User" x ON x.id = a.u
             WHERE a.d = days.day AND NOT x."isGuest") AS active_accounts,
          (SELECT count(*) FROM "Result" r WHERE r."createdAt"::date = days.day) AS tests,
          (SELECT count(*) FROM "Race" r WHERE r."createdAt"::date = days.day
             AND r.status = 'FINISHED') AS races,
          (SELECT count(*) FROM "User" x WHERE x."createdAt"::date = days.day
             AND NOT x."isGuest") AS signups
        FROM days ORDER BY days.day`;

      const [reach] = await this.prisma.$queryRaw<
        { wau: bigint; mau: bigint }[]
      >`
        WITH act AS (${activity(since)})
        SELECT
          count(DISTINCT u) FILTER (WHERE d >= ${weekAgo}::date) AS wau,
          count(DISTINCT u) AS mau
        FROM act`;

      const days = series.map(r => ({
        date: isoDay(r.day),
        active: num(r.active),
        activeAccounts: num(r.active_accounts),
        tests: num(r.tests),
        races: num(r.races),
        signups: num(r.signups),
      }));
      // Whole days only: today is still filling up.
      const complete = days.slice(0, -1);
      const lastWeek = complete.slice(-7);
      const prevWeek = complete.slice(-14, -7);
      const sum = (rows: typeof days, k: keyof (typeof days)[0]) =>
        rows.reduce((a, r) => a + (r[k] as number), 0);
      const avgDau = complete.length
        ? sum(complete, 'active') / complete.length
        : 0;
      const mau = num(reach.mau);
      const accounts = num(people.accounts);

      return {
        people: {
          accounts,
          guests: num(people.guests),
          verifiedShare: share(num(people.verified), accounts),
          newThisWeek: num(people.new_week),
          newLastWeek: num(people.new_prev),
        },
        active: {
          yesterday: complete.at(-1)?.active ?? 0,
          dailyAverage: Math.round(avgDau * 10) / 10,
          weekly: num(reach.wau),
          monthly: mau,
          // Share of the month's people who show up on a typical day.
          stickiness:
            mau >= MIN_GROUP ? Math.round((avgDau / mau) * 1000) / 1000 : null,
        },
        week: {
          tests: sum(lastWeek, 'tests'),
          testsBefore: sum(prevWeek, 'tests'),
          races: sum(lastWeek, 'races'),
          racesBefore: sum(prevWeek, 'races'),
          signups: sum(lastWeek, 'signups'),
          signupsBefore: sum(prevWeek, 'signups'),
        },
        days,
      };
    });
  }

  // ------------------------------------------------------------ retention

  retention(now = new Date()) {
    return this.cached('retention', async () => {
      const today = startOfUtcDay(now);
      // Monday of this week (UTC).
      const monday = new Date(
        today.getTime() - ((today.getUTCDay() + 6) % 7) * DAY,
      );
      const WEEKS = 8;
      const first = new Date(monday.getTime() - (WEEKS - 1) * 7 * DAY);

      const sizes = await this.prisma.$queryRaw<
        { cohort: Date; size: bigint }[]
      >`
        SELECT date_trunc('week', "createdAt")::date AS cohort, count(*) AS size
        FROM "User" WHERE NOT "isGuest" AND "createdAt" >= ${first}
        GROUP BY 1`;
      const rows = await this.prisma.$queryRaw<
        { cohort: Date; week: number; active: bigint }[]
      >`
        WITH people AS (
          SELECT id, date_trunc('week', "createdAt")::date AS cohort
          FROM "User" WHERE NOT "isGuest" AND "createdAt" >= ${first}
        ),
        act AS (${activity(first)})
        SELECT p.cohort,
          ((date_trunc('week', a.d)::date - p.cohort) / 7)::int AS week,
          count(DISTINCT p.id) AS active
        FROM people p JOIN act a ON a.u = p.id
        WHERE date_trunc('week', a.d)::date > p.cohort
        GROUP BY 1, 2`;

      const cohorts = new Map<
        string,
        { size: number; weeks: Map<number, number> }
      >();
      for (const r of sizes) {
        cohorts.set(isoDay(r.cohort), { size: num(r.size), weeks: new Map() });
      }
      for (const r of rows) {
        cohorts.get(isoDay(r.cohort))?.weeks.set(r.week, num(r.active));
      }
      const table = [];
      for (let i = 0; i < WEEKS; i++) {
        const start = new Date(first.getTime() + i * 7 * DAY);
        const key = isoDay(start);
        const c = cohorts.get(key);
        const size = c?.size ?? 0;
        // Weeks that have fully passed since the cohort's week.
        const elapsed = Math.floor(
          (monday.getTime() - start.getTime()) / (7 * DAY),
        );
        table.push({
          week: key,
          size: safe(size),
          // Share still active N weeks later (week 1 = the week after).
          returned: Array.from(
            { length: Math.min(elapsed, WEEKS - 1) },
            (_, n) => share(c?.weeks.get(n + 1) ?? 0, size),
          ),
        });
      }

      // How regular are people: days active in the last 30 (accounts).
      const since = new Date(today.getTime() - 30 * DAY);
      const buckets = await this.prisma.$queryRaw<
        { bucket: string; people: bigint }[]
      >`
        WITH act AS (${activity(since)}),
        per AS (
          SELECT a.u, count(DISTINCT a.d) AS days FROM act a
          JOIN "User" x ON x.id = a.u WHERE NOT x."isGuest" GROUP BY a.u
        )
        SELECT CASE WHEN days = 1 THEN '1'
                    WHEN days <= 4 THEN '2-4'
                    WHEN days <= 14 THEN '5-14'
                    ELSE '15+' END AS bucket,
               count(*) AS people
        FROM per GROUP BY 1`;
      const regularity = ['1', '2-4', '5-14', '15+'].map(bucket => ({
        days: bucket,
        people: safe(num(buckets.find(b => b.bucket === bucket)?.people)),
      }));

      // Streak reminders: did the reminded play that day?
      const [reminders] = await this.prisma.$queryRaw<
        { sent: bigint; played: bigint }[]
      >`
        SELECT count(*) AS sent,
          count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM "DailyPlay" p WHERE p."userId" = n."userId"
              AND p.date = to_char(n."createdAt", 'YYYY-MM-DD'))) AS played
        FROM "Notification" n
        WHERE n.kind = 'daily_reminder' AND n."createdAt" >= ${new Date(today.getTime() - 14 * DAY)}`;

      // Who turned what off: a signal that something is too noisy.
      const [{ accounts }] = await this.prisma.$queryRaw<
        { accounts: bigint }[]
      >`
        SELECT count(*) AS accounts FROM "User" WHERE NOT "isGuest"`;
      const muted = await this.prisma.$queryRaw<
        { group: string; people: bigint }[]
      >`
        SELECT g AS group, count(*) AS people
        FROM "User", unnest("mutedNotifications") AS g
        WHERE NOT "isGuest" GROUP BY g`;
      const total = num(accounts);

      return {
        minGroup: MIN_GROUP,
        cohorts: table,
        regularity,
        reminders: {
          sent: num(reminders.sent),
          playedSameDay: share(num(reminders.played), num(reminders.sent)),
        },
        mutedGroups: Object.keys(NOTIFICATION_GROUPS).map(group => ({
          group,
          share: share(num(muted.find(m => m.group === group)?.people), total),
        })),
      };
    });
  }

  // ------------------------------------------------------------- practice

  practice(now = new Date()) {
    return this.cached('practice', async () => {
      const since = new Date(startOfUtcDay(now).getTime() - 30 * DAY);
      const [totals] = await this.prisma.$queryRaw<
        {
          tests: bigint;
          people: bigint;
          flagged: bigint;
          median_wpm: number | null;
          median_acc: number | null;
          seconds: number | null;
          punctuation: bigint;
          numbers: bigint;
        }[]
      >`
        SELECT count(*) AS tests, count(DISTINCT "userId") AS people,
          count(*) FILTER (WHERE flagged) AS flagged,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY wpm) FILTER (WHERE NOT flagged) AS median_wpm,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY accuracy) FILTER (WHERE NOT flagged) AS median_acc,
          sum(duration) AS seconds,
          count(*) FILTER (WHERE punctuation) AS punctuation,
          count(*) FILTER (WHERE numbers) AS numbers
        FROM "Result" WHERE "createdAt" >= ${since}`;
      const tests = num(totals.tests);

      const group = async (column: Prisma.Sql, limit = 10) => {
        const rows = await this.prisma.$queryRaw<
          { label: string; tests: bigint; people: bigint }[]
        >`
          SELECT ${column} AS label, count(*) AS tests, count(DISTINCT "userId") AS people
          FROM "Result" WHERE "createdAt" >= ${since}
          GROUP BY 1 ORDER BY 2 DESC LIMIT ${limit}`;
        // A mix row used by fewer than five people is folded away.
        return rows
          .filter(r => num(r.people) >= MIN_GROUP)
          .map(r => ({
            label: String(r.label),
            share: share(num(r.tests), tests),
          }));
      };

      const speed = await this.prisma.$queryRaw<
        { bucket: number; tests: bigint }[]
      >`
        SELECT LEAST(floor(wpm / 20)::int, 7) AS bucket, count(*) AS tests
        FROM "Result" WHERE "createdAt" >= ${since} AND NOT flagged GROUP BY 1`;
      const reasons = await this.prisma.$queryRaw<
        { reason: string; tests: bigint }[]
      >`
        SELECT COALESCE("flagReason", 'unknown') AS reason, count(*) AS tests
        FROM "Result" WHERE "createdAt" >= ${since} AND flagged GROUP BY 1 ORDER BY 2 DESC`;

      return {
        tests,
        people: num(totals.people),
        hoursTyped: Math.round(num(totals.seconds) / 360) / 10,
        medianWpm:
          totals.median_wpm === null ? null : Math.round(totals.median_wpm),
        medianAccuracy:
          totals.median_acc === null
            ? null
            : Math.round(totals.median_acc * 10) / 10,
        flaggedShare: tests ? share(num(totals.flagged), tests) : null,
        flagReasons: reasons.map(r => ({
          reason: r.reason,
          tests: num(r.tests),
        })),
        punctuationShare: tests ? share(num(totals.punctuation), tests) : null,
        numbersShare: tests ? share(num(totals.numbers), tests) : null,
        kinds: await group(Prisma.sql`kind`),
        modes: await group(Prisma.sql`mode || ' ' || submode`, 8),
        languages: await group(Prisma.sql`"testLanguage"`),
        speed: Array.from({ length: 8 }, (_, i) => ({
          from: i * 20,
          to: i === 7 ? null : i * 20 + 20,
          tests: num(speed.find(s => s.bucket === i)?.tests),
        })),
      };
    });
  }

  // ---------------------------------------------------------------- races

  races(now = new Date()) {
    return this.cached('races', async () => {
      const today = startOfUtcDay(now);
      const since = new Date(today.getTime() - 30 * DAY);
      const [totals] = await this.prisma.$queryRaw<
        {
          created: bigint;
          finished: bigint;
          cancelled: bigint;
          quick: bigint;
          grand_prix: bigint;
          rematches: bigint;
          with_ghosts: bigint;
        }[]
      >`
        SELECT count(*) AS created,
          count(*) FILTER (WHERE status = 'FINISHED') AS finished,
          count(*) FILTER (WHERE status = 'CANCELLED') AS cancelled,
          count(*) FILTER (WHERE quick AND "grandPrixDate" IS NULL) AS quick,
          count(*) FILTER (WHERE "grandPrixDate" IS NOT NULL) AS grand_prix,
          count(*) FILTER (WHERE "rematchId" IS NOT NULL) AS rematches,
          count(*) FILTER (WHERE status = 'FINISHED' AND CASE
            WHEN jsonb_typeof(ghosts::jsonb) = 'array'
            THEN jsonb_array_length(ghosts::jsonb) > 0 ELSE false END) AS with_ghosts
        FROM "Race" WHERE "createdAt" >= ${since}`;
      const [field] = await this.prisma.$queryRaw<
        { racers: number | null; finished_share: number | null }[]
      >`
        SELECT avg(n)::float AS racers, avg(done)::float AS finished_share FROM (
          SELECT count(*) AS n,
            avg(CASE WHEN rr."completionTime" IS NOT NULL THEN 1 ELSE 0 END) AS done
          FROM "RaceResult" rr JOIN "Race" r ON r.id = rr."raceId"
          WHERE r.status = 'FINISHED' AND r."createdAt" >= ${since}
          GROUP BY r.id) t`;
      const perDay = await this.prisma.$queryRaw<
        { day: Date; quick: bigint; custom: bigint; grand_prix: bigint }[]
      >`
        WITH days AS (SELECT generate_series(${since}::date, ${today}::date, '1 day')::date AS day)
        SELECT days.day,
          count(r.id) FILTER (WHERE r.quick AND r."grandPrixDate" IS NULL) AS quick,
          count(r.id) FILTER (WHERE NOT r.quick) AS custom,
          count(r.id) FILTER (WHERE r."grandPrixDate" IS NOT NULL) AS grand_prix
        FROM days LEFT JOIN "Race" r ON r."createdAt"::date = days.day AND r.status = 'FINISHED'
        GROUP BY days.day ORDER BY days.day`;
      const ratings = await this.prisma.$queryRaw<
        { bucket: number; people: bigint }[]
      >`
        SELECT LEAST(GREATEST(floor("raceRating" / 200)::int, 3), 9) AS bucket, count(*) AS people
        FROM "User" WHERE NOT "isGuest" AND "ratedRaces" >= 5 GROUP BY 1`;
      const grandPrix = await this.prisma.$queryRaw<
        { date: string; status: string; racers: number; signups: bigint }[]
      >`
        SELECT r."grandPrixDate" AS date, r.status::text AS status,
          cardinality(r.participants) AS racers,
          (SELECT count(*) FROM "GrandPrixSignup" s WHERE s.date = r."grandPrixDate") AS signups
        FROM "Race" r WHERE r."grandPrixDate" IS NOT NULL
        ORDER BY r."grandPrixDate" DESC LIMIT 14`;
      const created = num(totals.created);
      return {
        created,
        finishedShare: created ? share(num(totals.finished), created) : null,
        cancelledShare: created ? share(num(totals.cancelled), created) : null,
        quickShare: created ? share(num(totals.quick), created) : null,
        grandPrix: num(totals.grand_prix),
        rematchShare: num(totals.finished)
          ? share(num(totals.rematches), num(totals.finished))
          : null,
        ghostShare: num(totals.finished)
          ? share(num(totals.with_ghosts), num(totals.finished))
          : null,
        averageRacers:
          field.racers === null ? null : Math.round(field.racers * 10) / 10,
        finishedRacersShare:
          field.finished_share === null
            ? null
            : Math.round(field.finished_share * 1000) / 1000,
        days: perDay.map(d => ({
          date: isoDay(d.day),
          quick: num(d.quick),
          custom: num(d.custom),
          grandPrix: num(d.grand_prix),
        })),
        ratings: Array.from({ length: 7 }, (_, i) => {
          const bucket = i + 3;
          return {
            from: bucket === 3 ? null : bucket * 200,
            to: bucket === 9 ? null : bucket * 200 + 200,
            people: safe(num(ratings.find(r => r.bucket === bucket)?.people)),
          };
        }),
        grandPrixDays: grandPrix.map(g => ({
          date: g.date,
          status: g.status,
          racers: safe(num(g.racers)),
          signups: safe(num(g.signups)),
        })),
      };
    });
  }

  // --------------------------------------------------------------- system

  system(now = new Date()) {
    return this.cached('system', async () => {
      const weekAgo = new Date(now.getTime() - 7 * DAY);
      const [db] = await this.prisma.$queryRaw<{ bytes: bigint }[]>`
        SELECT pg_database_size(current_database()) AS bytes`;
      const tables = await this.prisma.$queryRaw<
        { name: string; rows: bigint; bytes: bigint }[]
      >`
        SELECT c.relname AS name, GREATEST(c.reltuples, 0)::bigint AS rows,
               pg_total_relation_size(c.oid) AS bytes
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind = 'r' AND n.nspname = current_schema()
          AND c.relname NOT LIKE '\\_prisma%'
        ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 12`;
      const notes = await this.prisma.$queryRaw<
        { kind: string; sent: bigint; read: bigint }[]
      >`
        SELECT kind, count(*) AS sent, count("readAt") AS read
        FROM "Notification" WHERE "createdAt" >= ${weekAgo}
        GROUP BY kind ORDER BY 2 DESC`;
      const [feedback] = await this.prisma.$queryRaw<
        { open: bigint; week: bigint }[]
      >`
        SELECT count(*) FILTER (WHERE status = 'open') AS open,
               count(*) FILTER (WHERE "createdAt" >= ${weekAgo}) AS week
        FROM "Feedback"`;
      const [extension] = await this.prisma.$queryRaw<
        { browsers: bigint; accounts: bigint; results: bigint }[]
      >`
        SELECT (SELECT count(*) FROM "ExtensionLink") AS browsers,
               (SELECT count(DISTINCT "userId") FROM "ExtensionLink") AS accounts,
               (SELECT count(*) FROM "ExtensionResult" WHERE "createdAt" >= ${weekAgo}) AS results`;
      const [openRaces] = await this.prisma.$queryRaw<{ open: bigint }[]>`
        SELECT count(*) AS open FROM "Race"
        WHERE status IN ('WAITING', 'COUNTDOWN', 'RUNNING')`;
      const gp = grandPrixTime();
      return {
        database: {
          bytes: num(db.bytes),
          tables: tables.map(t => ({
            name: t.name,
            rows: num(t.rows),
            bytes: num(t.bytes),
          })),
        },
        notifications: notes.map(n => ({
          kind: n.kind,
          sent: num(n.sent),
          readShare: share(num(n.read), num(n.sent)),
        })),
        feedback: { open: num(feedback.open), thisWeek: num(feedback.week) },
        extension: {
          browsers: num(extension.browsers),
          accounts: safe(num(extension.accounts)),
          resultsThisWeek: num(extension.results),
        },
        openRaces: num(openRaces.open),
        schedule: {
          streakReminderHour: reminderHour(),
          grandPrix: `${String(gp.hour).padStart(2, '0')}:${String(gp.minute).padStart(2, '0')}`,
          keyStatHalfLifeDays: recentHalfLifeDays(),
        },
        server: {
          uptimeSeconds: Math.round(process.uptime()),
          node: process.version,
          version: process.env.APP_VERSION ?? process.env.GIT_SHA ?? null,
          email: Boolean(process.env.SMTP_HOST),
        },
      };
    });
  }
}
