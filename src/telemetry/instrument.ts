/**
 * Loaded first by main.ts, before Nest, Express, socket.io, Prisma and pino,
 * so their instrumentation can hook in.
 */
import { initErrorReporting } from './errors';
import { startTelemetry } from './sdk';

initErrorReporting();
startTelemetry();
