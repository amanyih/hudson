import { registerAs } from '@nestjs/config';
import { Config, RaceConfig } from '../types/config.type';

const num = (value: string | undefined, fallback: number) =>
  value && Number.isFinite(Number(value)) ? Number(value) : fallback;

export default registerAs(Config.RACE, (): RaceConfig => ({
  countdownMs: num(process.env.RACE_COUNTDOWN_MS, 5_000),
  msPerWord: num(process.env.RACE_MS_PER_WORD, 3_000),
  minDurationMs: num(process.env.RACE_MIN_DURATION_MS, 60_000),
  maxDurationMs: num(process.env.RACE_MAX_DURATION_MS, 20 * 60_000),
  reconnectGraceMs: num(process.env.RACE_RECONNECT_GRACE_MS, 5_000),
  maxWpm: num(process.env.RACE_MAX_WPM, 350),
  /** A quick race starts this long after it opens… */
  quickFillMs: num(process.env.RACE_QUICK_FILL_MS, 10_000),
  /** …or this soon after a second racer joins, whichever is first. */
  quickJoinedMs: num(process.env.RACE_QUICK_JOINED_MS, 4_000),
}));
