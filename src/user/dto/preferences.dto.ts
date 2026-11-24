import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
} from 'class-validator';
import { NOTIFICATION_GROUP_IDS } from '../../notification/notification-groups';

/** Account preferences kept by the server (the rest live in the browser). */
export class UpdatePreferencesDto {
  /** Notification groups to turn off; the full list replaces the old one. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(NOTIFICATION_GROUP_IDS.length)
  @IsIn(NOTIFICATION_GROUP_IDS, { each: true })
  mutedNotifications?: string[];

  /** Finished or skipped the walkthrough (false shows it again). */
  @IsOptional()
  @IsBoolean()
  tourDone?: boolean;

  /** Let quick races replay your runs as ghosts. */
  @IsOptional()
  @IsBoolean()
  allowGhost?: boolean;
}
