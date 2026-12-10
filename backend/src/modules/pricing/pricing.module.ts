import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { City, PromoCode, Ride, SurgeRule, VehicleClass } from '../../database/entities';
import { PricingService } from './pricing.service';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([City, VehicleClass, SurgeRule, PromoCode, Ride])],
  providers: [PricingService],
  exports: [PricingService],
})
export class PricingModule {}
