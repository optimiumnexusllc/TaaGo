import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PERMISSION_RESOLVER } from '../../common/auth';
import { StaffRole, Tenant, User } from '../../database/entities';
import { AccessController } from './access.controller';
import { AccessService } from './access.service';

/** Rôles et permissions de l'équipe ; global : la garde d'authentification et les modules l'utilisent */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([User, StaffRole, Tenant])],
  controllers: [AccessController],
  providers: [AccessService, { provide: PERMISSION_RESOLVER, useExisting: AccessService }],
  exports: [AccessService, PERMISSION_RESOLVER],
})
export class AccessModule {}
