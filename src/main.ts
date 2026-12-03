// First: instrumentation must load before the modules it hooks into.
import './telemetry/instrument';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const { port } = configureApp(app);
  await app.listen(port);
}
bootstrap();
