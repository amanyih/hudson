import { Module } from '@nestjs/common';
import { ProgressModule } from '../progress/progress.module';
import { ExtensionTokenGuard } from './extension-token.guard';
import { ExtensionController } from './extension.controller';
import { ExtensionService } from './extension.service';

@Module({
  imports: [ProgressModule],
  controllers: [ExtensionController],
  providers: [ExtensionService, ExtensionTokenGuard],
})
export class ExtensionModule {}
