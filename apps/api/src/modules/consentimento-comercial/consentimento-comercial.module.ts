import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { AUDIT_LOG_REPOSITORY, USER_REPOSITORY } from '../auth/auth.constants';
import { AuditLogMongoRepository } from '../auth/infrastructure/mongo/audit-log-mongo.repository';
import { AuditLogMongo, AuditLogSchema } from '../auth/infrastructure/mongo/audit-log.schema';
import { UserMongoRepository } from '../auth/infrastructure/mongo/user-mongo.repository';
import { UserMongo, UserSchema } from '../auth/infrastructure/mongo/user.schema';
import { JwtAuthGuard } from '../auth/presentation/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/presentation/guards/roles.guard';
import { PacientesModule } from '../pacientes/pacientes.module';
import { ConsentimentoComercialController } from './consentimento-comercial.controller';
import { ConsentimentoComercialMongo, ConsentimentoComercialSchema } from './consentimento-comercial.schema';
import { ConsentimentoComercialService } from './consentimento-comercial.service';

// Direito 9: exporta a guarda única (`assertPodeCompartilharComercial`). Qualquer módulo que envie dado identificável de
// paciente para fora do sistema em direção ao setor comercial de estomia importa este módulo e chama a guarda.
@Module({
  imports: [
    ConfigModule,
    MongooseModule.forFeature([
      { name: ConsentimentoComercialMongo.name, schema: ConsentimentoComercialSchema },
      { name: AuditLogMongo.name, schema: AuditLogSchema },
      { name: UserMongo.name, schema: UserSchema },
    ]),
    PacientesModule,
  ],
  controllers: [ConsentimentoComercialController],
  providers: [
    ConsentimentoComercialService,
    JwtAuthGuard,
    RolesGuard,
    { provide: AUDIT_LOG_REPOSITORY, useClass: AuditLogMongoRepository },
    { provide: USER_REPOSITORY, useClass: UserMongoRepository },
  ],
  exports: [ConsentimentoComercialService],
})
export class ConsentimentoComercialModule {}
