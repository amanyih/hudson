import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { NotificationModule } from '../notification/notification.module';
import { ReminderService } from './reminder.service';

@Module({
  imports: [MailModule, NotificationModule],
  providers: [ReminderService],
  exports: [ReminderService],
})
export class ReminderModule {}
