/**
 * Per-worker environment: the non-secret test settings, and this worker's
 * own database, cloned from the migrated template when the worker starts.
 *
 * The name is random rather than derived from VITEST_POOL_ID: when the unit
 * and integration projects run in one invocation (`test:all`,
 * `test:coverage`), two live workers can share a pool id, and with a shared
 * database each one's per-test TRUNCATE empties the other's tables.
 */
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { config } from 'dotenv';
import { beforeAll, inject } from 'vitest';
import { TEMPLATE_DATABASE } from './database';

config({ path: 'test/integration.env', override: true, quiet: true });

const server = inject('postgresUrl');
const database = `hudson_${randomUUID().replaceAll('-', '').slice(0, 16)}`;

/** Postgres refuses to copy a template while anything else is reading it. */
const templateBusy = (error: unknown) =>
  String((error as Error)?.message).includes(
    'is being accessed by other users',
  );

/** Runs before each file's own hooks, so the app boots on this database. */
beforeAll(async () => {
  const admin = new PrismaClient({
    datasources: { db: { url: `${server}/postgres` } },
  });
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        await admin.$executeRawUnsafe(
          `CREATE DATABASE "${database}" TEMPLATE "${TEMPLATE_DATABASE}"`,
        );
        break;
      } catch (error) {
        if (!templateBusy(error) || attempt === 20) throw error;
        await new Promise(resolve => setTimeout(resolve, 50 * attempt));
      }
    }
  } finally {
    await admin.$disconnect();
  }
  process.env.DATABASE_URL = `${server}/${database}?schema=public`;
});
