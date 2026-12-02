export type DatabaseConfig = {
  datasources: {
    db: {
      url: string;
    };
  };
};

export type AuthConfig = {
  jwt: {
    issuer?: string;
    audience?: string;
    jwksUrl?: string;
  };
};

export type EnvConfig = {
  port: number;
  environment: string;
  corsOrigins: string[];
};

export type RaceConfig = {
  /** Delay between the host pressing start and typing opening. */
  countdownMs: number;
  /** Time allowed per race word before unfinished racers are cut off. */
  msPerWord: number;
  minDurationMs: number;
  maxDurationMs: number;
  /** How long a disconnected racer has to come back before being skipped. */
  reconnectGraceMs: number;
  /** Finishes faster than this are rejected as implausible. */
  maxWpm: number;
  quickFillMs: number;
  quickJoinedMs: number;
};

export enum Config {
  DATABASE = 'database',
  AUTH = 'auth',
  ENV = 'env',
  RACE = 'race',
}

export enum Environment {
  DEVELOPMENT = 'development',
  PRODUCTION = 'production',
  TEST = 'test',
}
