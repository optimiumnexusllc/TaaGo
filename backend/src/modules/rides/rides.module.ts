import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Driver, PromoCode, Ride, RideBid, RideMessage, SosAlert, Tenant, User } from '../../database/entities';
import { DispatchModule } from '../dispatch/dispatch.module';
import { PaymentsModule } from '../payments/payments.module';
import { RidesController, TrackController } from './rides.controller';
import { TrackPageController } from './track-page.controller';
import { RidesService } from './rides.service';
import { SchedulerService } from './scheduler.service';

@Module({
  imports: [TypeOrmModule.forFeature([Ride, Driver, User, PromoCode, SosAlert, RideBid, RideMessage, Tenant]), DispatchModule, PaymentsModule],
  controllers: [RidesController, TrackController, TrackPageController],
  providers: [RidesService, SchedulerService],
  exports: [RidesService, SchedulerService],
})
export class RidesModule {}
