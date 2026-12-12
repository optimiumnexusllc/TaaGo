import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Driver, Payment, Ride, User } from '../../database/entities';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { AirtimeService } from './airtime.service';

@Module({
  imports: [TypeOrmModule.forFeature([Payment, Ride, User, Driver])],
  controllers: [PaymentsController],
  providers: [PaymentsService, AirtimeService],
  exports: [PaymentsService, AirtimeService],
})
export class PaymentsModule {}
