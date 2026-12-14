import { Global, Module } from '@nestjs/common';
import { FleetPayoutController, FleetPortalController } from './fleet-portal.controller';
import { PartnerAdminController, PartnerSelfController } from './partners.controller';
import { PartnersService } from './partners.service';

/** Candidatures des partenaires et webhooks sortants (global : les courses et le commerce émettent leurs événements) */
@Global()
@Module({
  controllers: [PartnerSelfController, PartnerAdminController, FleetPortalController, FleetPayoutController],
  providers: [PartnersService],
  exports: [PartnersService],
})
export class PartnersModule {}
