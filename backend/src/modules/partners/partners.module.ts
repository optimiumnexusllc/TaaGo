import { Global, Module } from '@nestjs/common';
import { FleetPayoutController, FleetPortalController } from './fleet-portal.controller';
import { PartnerAdminController, PartnerSelfController } from './partners.controller';
import { DealerController, DriverPartnerToolsController, ProspectAdminController, VehicleAdminController } from './partner-tools.controller';
import { PartnerToolsService } from './partner-tools.service';
import { PartnersService } from './partners.service';

/** Candidatures des partenaires et webhooks sortants (global : les courses et le commerce émettent leurs événements) */
@Global()
@Module({
  controllers: [
    PartnerSelfController,
    PartnerAdminController,
    FleetPortalController,
    FleetPayoutController,
    DriverPartnerToolsController,
    DealerController,
    ProspectAdminController,
    VehicleAdminController,
  ],
  providers: [PartnersService, PartnerToolsService],
  exports: [PartnersService, PartnerToolsService],
})
export class PartnersModule {}
