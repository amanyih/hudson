import { IsJWT } from 'class-validator';

export class ClaimGuestDto {
  @IsJWT()
  token: string;
}
