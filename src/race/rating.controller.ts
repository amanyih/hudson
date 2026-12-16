import { Controller, Get, Query } from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { Public } from '../auth/decorator/public.decorator';
import { RatingBoardQueryDto } from './dto/rating-board.dto';
import { PLACEMENT_RACES } from './rating';
import { RatingService } from './rating.service';

@Controller('ratings')
export class RatingController {
  constructor(private readonly ratings: RatingService) {}

  /**
   * The race rating board: everyone, or you and your friends (signed in).
   * Signed in, `me` is your own rating and rank.
   */
  @Public()
  @Get()
  async board(@Query() q: RatingBoardQueryDto, @GetUser() user?: User) {
    const friends = q.scope === 'friends' && user ? user.id : undefined;
    const [entries, racers, me] = await Promise.all([
      this.ratings.board({ limit: q.limit, friendsOfUser: friends }),
      this.ratings.racers(),
      user ? this.ratings.mine(user.id) : null,
    ]);
    return { entries, racers, placementRaces: PLACEMENT_RACES, me };
  }
}
