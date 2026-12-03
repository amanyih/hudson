/**
 * Integration test database: a throwaway Postgres (Testcontainers),
 * migrated and seeded once as a template. Each worker clones its own copy
 * when it starts (test/setup/environment.ts), so test files run in parallel
 * without sharing data.
 */
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { execFileSync } from 'node:child_process';
import type { TestProject } from 'vitest/node';

/** Migrated and seeded once; every test database is a copy of it. */
export const TEMPLATE_DATABASE = 'hudson_template';

/**
 * For the API run as its own process (telemetry/export.spec.ts), so it
 * never shares a worker's database while that worker's tests reset it.
 */
export const PROCESS_DATABASE = 'hudson_process';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Server URL without a database name, e.g. postgresql://u:p@host:port */
    postgresUrl: string;
  }
}

let container: StartedPostgreSqlContainer | undefined;

export default async function setup(project: TestProject) {
  container = await new PostgreSqlContainer('postgres:17-alpine')
    .withDatabase(TEMPLATE_DATABASE)
    .start();
  const server = `postgresql://${container.getUsername()}:${container.getPassword()}@${container.getHost()}:${container.getPort()}`;
  const template = `${server}/${TEMPLATE_DATABASE}?schema=public`;
  const env = { ...process.env, DATABASE_URL: template };
  const prisma = (...args: string[]) =>
    execFileSync('pnpm', ['exec', 'prisma', ...args], { env, stdio: 'pipe' });
  prisma('migrate', 'deploy');
  prisma('db', 'seed');

  await container.exec([
    'psql',
    '-U',
    container.getUsername(),
    '-d',
    'postgres',
    '-c',
    `CREATE DATABASE ${PROCESS_DATABASE} TEMPLATE ${TEMPLATE_DATABASE}`,
  ]);
  project.provide('postgresUrl', server);

  return async () => {
    await container?.stop();
  };
}
