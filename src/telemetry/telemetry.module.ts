import {
  Global,
  Injectable,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { errorReporter } from './errors';
import { stopTelemetry } from './sdk';

/** Flushes buffered telemetry and error reports when the app stops. */
@Injectable()
export class TelemetryShutdown implements OnApplicationShutdown {
  async onApplicationShutdown() {
    await Promise.allSettled([stopTelemetry(), errorReporter.flush()]);
  }
}

@Global()
@Module({ providers: [TelemetryShutdown] })
export class TelemetryModule {}
