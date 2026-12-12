import { Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module';
import { RidesModule } from '../rides/rides.module';
import { AccessController, AccessService } from './access';
import { AdminV9Controller, AdminV9Service, V9Scheduler } from './admin-v9';
import { CommerceController, CommerceService, SaleLinkPageController } from './commerce';
import { CommunityController, CommunityService } from './community';
import { FreightController, FreightService } from './freight';
import { LinesController, LinesService } from './lines';
import { ConvoyService, SchoolConvoyController, SchoolService } from './school-convoy';

/**
 * Version 9 : services de proximité (commerce WhatsApp, USSD/SMS, relais, scolaire, saisons,
 * solidarité chauffeurs, lignes à places, bourse de fret).
 */
@Module({
  imports: [RidesModule, PaymentsModule],
  controllers: [CommerceController, SaleLinkPageController, AccessController, SchoolConvoyController, CommunityController, LinesController, FreightController, AdminV9Controller],
  providers: [CommerceService, AccessService, SchoolService, ConvoyService, CommunityService, LinesService, FreightService, AdminV9Service, V9Scheduler],
  exports: [V9Scheduler, CommunityService],
})
export class V9Module {}
