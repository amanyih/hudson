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

export enum Config {
  DATABASE = 'database',
  AUTH = 'auth',
  ENV = 'env',
}

export enum Environment {
  DEVELOPMENT = 'development',
  PRODUCTION = 'production',
  TEST = 'test',
}
