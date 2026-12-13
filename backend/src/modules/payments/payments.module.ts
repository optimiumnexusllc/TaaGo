import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditLog, Driver, Payment, PaymentConnection, Ride, Tenant, User } from '../../database/entities';
import { PaymentsController } from './payments.controller';
import { PaymentsAdminController } from './payments-admin.controller';
import { PaymentsService } from './payments.service';
import { PaymentConnectionsService } from './payment-connections.service';
import { AirtimeService } from './airtime.service';

@Module({
  imports: [TypeOrmModule.forFeature([Payment, Ride, User, Driver, PaymentConnection, Tenant, AuditLog])],
  controllers: [PaymentsController, PaymentsAdminController],
  providers: [PaymentsService, PaymentConnectionsService, AirtimeService],
  exports: [PaymentsService, PaymentConnectionsService, AirtimeService],
})
export class PaymentsModule {}
