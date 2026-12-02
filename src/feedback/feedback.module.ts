import {
  Body,
  Controller,
  Get,
  Headers,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import { assertAdmin } from '../auth/admin';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { Public } from '../auth/decorator/public.decorator';
import {
  UserRateLimit,
  UserRateLimitGuard,
} from '../auth/guard/user-rate-limit.guard';
import { PrismaService } from '../prisma/prisma.service';

export const FEEDBACK_KINDS = ['bug', 'idea', 'other'] as const;
export const FEEDBACK_STATUSES = ['new', 'seen', 'done'] as const;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

class SendFeedbackDto {
  @IsIn(FEEDBACK_KINDS)
  kind: (typeof FEEDBACK_KINDS)[number];

  @Transform(trim)
  @IsString()
  @Length(5, 4000)
  message: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  page?: string;

  /** Signed-out senders can leave an address for a reply. */
  @IsOptional()
  @Transform(trim)
  @IsEmail()
  @MaxLength(200)
  email?: string;
}

class FeedbackQueryDto {
  @IsOptional()
  @IsIn([...FEEDBACK_STATUSES, 'all'])
  status?: string;
}

class FeedbackStatusDto {
  @IsIn(FEEDBACK_STATUSES)
  status: (typeof FEEDBACK_STATUSES)[number];
}

@Injectable()
export class FeedbackService {
  constructor(private prisma: PrismaService) {}

  send(dto: SendFeedbackDto, user?: User, userAgent?: string) {
    return this.prisma.feedback.create({
      data: {
        kind: dto.kind,
        message: dto.message,
        page: dto.page,
        // Signed in: reply to the account's address; it's not asked twice.
        email: user && !user.isGuest ? user.email : dto.email,
        userAgent: userAgent?.slice(0, 300),
        userId: user && !user.isGuest ? user.id : null,
      },
      select: { id: true, kind: true, createdAt: true },
    });
  }

  list(status = 'new') {
    return this.prisma.feedback.findMany({
      where: status === 'all' ? {} : { status },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        User: {
          select: {
            username: true,
            UserData: { select: { displayName: true } },
          },
        },
      },
    });
  }

  async setStatus(id: string, status: string) {
    const { count } = await this.prisma.feedback.updateMany({
      where: { id },
      data: { status },
    });
    if (!count) throw new NotFoundException('Feedback not found');
    return { id, status };
  }
}

/** Bug reports and ideas: anyone sends; admins read and triage. */
@Controller('feedback')
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Public()
  @Post()
  @UseGuards(UserRateLimitGuard)
  @UserRateLimit({
    name: 'feedback',
    env: 'FEEDBACK_RATE_LIMIT_PER_MINUTE',
    perMinute: 5,
  })
  send(
    @Body() dto: SendFeedbackDto,
    @Headers('user-agent') userAgent?: string,
    @GetUser() user?: User,
  ) {
    return this.feedback.send(dto, user, userAgent);
  }

  @Get()
  list(@Query() q: FeedbackQueryDto, @GetUser() user: User) {
    assertAdmin(user);
    return this.feedback.list(q.status);
  }

  @Patch(':id')
  setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FeedbackStatusDto,
    @GetUser() user: User,
  ) {
    assertAdmin(user);
    return this.feedback.setStatus(id, dto.status);
  }
}

@Module({
  controllers: [FeedbackController],
  providers: [FeedbackService],
})
export class FeedbackModule {}
