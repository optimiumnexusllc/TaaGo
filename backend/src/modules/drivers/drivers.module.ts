import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Driver, Ride, User, VehicleClass } from '../../database/entities';
import { PaymentsModule } from '../payments/payments.module';
import { RidesModule } from '../rides/rides.module';
import { DriversController } from './drivers.controller';
import { DriversService } from './drivers.service';
import { FuelReportsController, FuelReportsService } from './fuel-reports';

@Module({
  imports: [TypeOrmModule.forFeature([Driver, User, Ride, VehicleClass]), RidesModule, PaymentsModule],
  controllers: [DriversController, FuelReportsController],
  providers: [DriversService, FuelReportsService],
})
export class DriversModule {}
