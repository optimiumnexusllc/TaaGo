import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ALL_ENTITIES } from '../../database/entities';
import { RidesModule } from '../rides/rides.module';
import { AdminController } from './admin.controller';

@Module({
  imports: [TypeOrmModule.forFeature(ALL_ENTITIES), RidesModule],
  controllers: [AdminController],
})
export class AdminModule {}
