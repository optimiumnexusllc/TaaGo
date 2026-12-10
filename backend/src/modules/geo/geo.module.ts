import { Global, Module } from '@nestjs/common';
import { DriverLocationsService } from './driver-locations.service';

@Global()
@Module({ providers: [DriverLocationsService], exports: [DriverLocationsService] })
export class GeoModule {}
