import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Driver, Ride, Tenant, User } from '../../database/entities';
import { DispatchService } from './dispatch.service';

@Module({
  imports: [TypeOrmModule.forFeature([Ride, Driver, User, Tenant])],
  providers: [DispatchService],
  exports: [DispatchService],
})
export class DispatchModule {}
