import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsLatitude, IsLongitude, IsOptional, IsString, MaxLength } from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/auth';
import { GrowthService } from './growth.service';

class PlaceDto {
  @IsOptional() @IsIn(['home', 'work', 'other']) kind?: 'home' | 'work' | 'other';
  @IsString() @MaxLength(60) label!: string;
  @IsOptional() @IsString() @MaxLength(200) address?: string;
  @Type(() => Number) @IsLatitude() lat!: number;
  @Type(() => Number) @IsLongitude() lng!: number;
}

@ApiTags('me')
@ApiBearerAuth()
@Controller('me')
export class GrowthController {
  constructor(private readonly growth: GrowthService) {}

  @Get('referral') referral(@CurrentUser() u: AuthUser) {
    return this.growth.referralSummary(u.sub);
  }
  /** Destinations proposées : lieux favoris et lieux fréquents à cette heure-ci */
  @Get('destinations') destinations(@CurrentUser() u: AuthUser) {
    return this.growth.destinations(u.sub);
  }
  @Get('places') places(@CurrentUser() u: AuthUser) {
    return this.growth.listPlaces(u.sub);
  }
  @Post('places') addPlace(@CurrentUser() u: AuthUser, @Body() dto: PlaceDto) {
    return this.growth.savePlace(u.sub, dto);
  }
  @Delete('places/:id') delPlace(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.growth.deletePlace(u.sub, id);
  }
}
