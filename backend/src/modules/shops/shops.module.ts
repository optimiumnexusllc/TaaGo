import { Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module';
import { RidesModule } from '../rides/rides.module';
import { AdminShopsController, MyShopsController, ShopsController } from './shops.controller';
import { ShopsScheduler } from './shops.scheduler';
import { ShopsService } from './shops.service';

/** Restauration et vitrine des commerces (menus, commandes, livraison par la plateforme) */
@Module({
  imports: [RidesModule, PaymentsModule],
  controllers: [ShopsController, MyShopsController, AdminShopsController],
  providers: [ShopsService, ShopsScheduler],
  exports: [ShopsService],
})
export class ShopsModule {}
