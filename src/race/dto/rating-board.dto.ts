import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

export class RatingBoardQueryDto {
  @IsOptional()
  @IsIn(['everyone', 'friends'])
  scope: 'everyone' | 'friends' = 'everyone';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 50;
}
