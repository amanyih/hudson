import { Module } from '@nestjs/common';
import { FriendModule } from '../friend/friend.module';
import { RaceModule } from '../race/race.module';
import { NotificationActionsController } from './notification-actions.controller';
import { NotificationActionsService } from './notification-actions.service';

/** Acting on notifications: needs friends and races, so it sits above both. */
@Module({
  imports: [FriendModule, RaceModule],
  controllers: [NotificationActionsController],
  providers: [NotificationActionsService],
})
export class NotificationActionsModule {}
