/**
 * Per-worker environment: the non-secret test settings, and this worker's
 * own database (cloned from the migrated template).
 */
import { config } from 'dotenv';
import { inject } from 'vitest';

config({ path: 'test/integration.env', override: true, quiet: true });
const worker = Number(process.env.VITEST_POOL_ID ?? 1);
process.env.DATABASE_URL = `${inject('postgresUrl')}/hudson_${worker}?schema=public`;
