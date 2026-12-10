import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Driver, Ride, User } from '../../database/entities';
import { PaymentsModule } from '../payments/payments.module';
import { RidesModule } from '../rides/rides.module';
import { DriversController } from './drivers.controller';
import { DriversService } from './drivers.service';

@Module({
  imports: [TypeOrmModule.forFeature([Driver, User, Ride]), RidesModule, PaymentsModule],
  controllers: [DriversController],
  providers: [DriversService],
})
export class DriversModule {}
