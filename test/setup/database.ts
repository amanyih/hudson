/**
 * Integration test database: a throwaway Postgres (Testcontainers),
 * migrated and seeded once as a template, then cloned for every worker so
 * test files run in parallel without sharing data.
 */
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { execFileSync } from 'node:child_process';
import type { TestProject } from 'vitest/node';

export const WORKERS = 4;

declare module 'vitest' {
  export interface ProvidedContext {
    /** Server URL without a database name, e.g. postgresql://u:p@host:port */
    postgresUrl: string;
  }
}

let container: StartedPostgreSqlContainer | undefined;

export default async function setup(project: TestProject) {
  container = await new PostgreSqlContainer('postgres:17-alpine')
    .withDatabase('hudson_template')
    .start();
  const server = `postgresql://${container.getUsername()}:${container.getPassword()}@${container.getHost()}:${container.getPort()}`;
  const template = `${server}/hudson_template?schema=public`;
  const env = { ...process.env, DATABASE_URL: template };
  const prisma = (...args: string[]) =>
    execFileSync('pnpm', ['exec', 'prisma', ...args], { env, stdio: 'pipe' });
  prisma('migrate', 'deploy');
  prisma('db', 'seed');

  for (let worker = 1; worker <= WORKERS; worker++) {
    await container.exec([
      'psql',
      '-U',
      container.getUsername(),
      '-d',
      'postgres',
      '-c',
      `CREATE DATABASE hudson_${worker} TEMPLATE hudson_template`,
    ]);
  }
  project.provide('postgresUrl', server);

  return async () => {
    await container?.stop();
  };
}
