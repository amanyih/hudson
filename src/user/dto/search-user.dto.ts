import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';

export class SearchUserDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 32)
  q: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  limit: number = 10;
}
