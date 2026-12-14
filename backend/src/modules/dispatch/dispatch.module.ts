import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { City, Driver, Ride, Tenant, User } from '../../database/entities';
import { DispatchService } from './dispatch.service';

@Module({
  imports: [TypeOrmModule.forFeature([Ride, Driver, User, Tenant, City])],
  providers: [DispatchService],
  exports: [DispatchService],
})
export class DispatchModule {}
