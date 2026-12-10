import { Controller, Get, Param } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/auth';
import { TenantsService } from './tenants.service';

@ApiTags('white-label')
@Controller('public/tenants')
export class TenantsController {
  constructor(private readonly tenants: TenantsService) {}

  @Public()
  @Get(':slug/config')
  config(@Param('slug') slug: string) {
    return this.tenants.publicConfig(slug);
  }
}
