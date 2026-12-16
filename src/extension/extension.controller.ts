import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUser } from '../auth/decorator/get-user.decorator';
import { Public } from '../auth/decorator/public.decorator';
import { ExtensionResultsDto } from './dto/extension-results.dto';
import { ExtensionRequest, ExtensionTokenGuard } from './extension-token.guard';
import { ExtensionService } from './extension.service';

@Controller('extension')
export class ExtensionController {
  constructor(private readonly extension: ExtensionService) {}

  // ---------------------------------------------- from the site (signed in)

  /** A token for a browser to link (shown once). */
  @Post('links')
  link(@GetUser() user: User) {
    return this.extension.link(user.id);
  }

  @Get('links')
  summary(@GetUser() user: User) {
    return this.extension.summary(user.id);
  }

  /** Unlinks every browser. */
  @Delete('links')
  unlinkAll(@GetUser() user: User) {
    return this.extension.unlinkAll(user.id);
  }

  // ------------------------------------- from the extension (its own token)

  /** Who this browser is linked to. */
  @Public()
  @UseGuards(ExtensionTokenGuard)
  @Get('me')
  me(@Req() req: ExtensionRequest) {
    const { user } = req.extension!;
    return {
      username: user.username,
      displayName: user.UserData?.displayName || user.username,
      avatar: user.UserData?.avatar ?? '',
    };
  }

  /** Unranked results: key stats only. */
  @Public()
  @UseGuards(ExtensionTokenGuard)
  @Post('results')
  @HttpCode(200)
  save(@Body() dto: ExtensionResultsDto, @Req() req: ExtensionRequest) {
    return this.extension.save(req.extension!.user.id, dto.results);
  }

  /** This browser unlinks itself. */
  @Public()
  @UseGuards(ExtensionTokenGuard)
  @Delete('session')
  unlink(@Req() req: ExtensionRequest) {
    return this.extension.unlink(req.extension!.linkId);
  }
}
