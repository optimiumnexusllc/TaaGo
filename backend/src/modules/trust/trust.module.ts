import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CallLog, Dispute, Driver, Ride, SelfieCheck, User, WalletTransaction } from '../../database/entities';
import { CallsService } from './calls.service';
import { SelfieService } from './selfie.service';
import { TrustAdminController, TrustController } from './trust.controller';
import { TrustService } from './trust.service';

/** Confiance et sécurité : appels masqués, selfies, contestations, conformité, droits */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([CallLog, Dispute, Driver, Ride, SelfieCheck, User, WalletTransaction])],
  controllers: [TrustController, TrustAdminController],
  providers: [CallsService, SelfieService, TrustService],
  exports: [CallsService, SelfieService, TrustService],
})
export class TrustModule {}
