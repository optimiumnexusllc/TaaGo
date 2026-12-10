import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Driver, IncentivePayout, IncentiveProgram, Ride, SavedPlace, SubscriptionPlan, User } from '../../database/entities';
import { GrowthController } from './growth.controller';
import { GrowthService } from './growth.service';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([User, Driver, Ride, SavedPlace, SubscriptionPlan, IncentiveProgram, IncentivePayout])],
  controllers: [GrowthController],
  providers: [GrowthService],
  exports: [GrowthService],
})
export class GrowthModule {}
