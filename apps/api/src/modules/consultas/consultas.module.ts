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
import { CobrancasModule } from '../cobrancas/cobrancas.module';
import { PacientesModule } from '../pacientes/pacientes.module';
import { ProdutosModule } from '../produtos/produtos.module';
import { LesoesService } from './application/lesoes.service';
import { LESAO_REPOSITORY, ESTOMA_REPOSITORY, DEMARCACAO_REPOSITORY, CONSENTIMENTO_PACIENTE_REPOSITORY } from './consultas.constants';
import { ConsentimentosPacienteService } from './application/consentimentos-paciente.service';
import { ConsentimentoPacienteMongoRepository } from './infrastructure/mongo/consentimento-paciente-mongo.repository';
import {
  AnexoTermoConsentimentoMongo,
  AnexoTermoConsentimentoSchema,
  ConsentimentoPacienteMongo,
  ConsentimentoPacienteSchema,
} from './infrastructure/mongo/consentimento-paciente.schema';
import { ConsentimentosPacienteController } from './presentation/consentimentos-paciente.controller';
import { EstomasService } from './application/estomas.service';
import { DemarcacoesService } from './application/demarcacoes.service';
import { PendenciasService } from './application/pendencias.service';
import { EstomaMongoRepository } from './infrastructure/mongo/estoma-mongo.repository';
import { DemarcacaoMongoRepository } from './infrastructure/mongo/demarcacao-mongo.repository';
import { EstomaMongo, EstomaSchema } from './infrastructure/mongo/estoma.schema';
import {
  AdendoDemarcacaoMongo,
  AdendoDemarcacaoSchema,
  AnexoDemarcacaoMongo,
  AnexoDemarcacaoSchema,
  DemarcacaoMongo,
  DemarcacaoSchema,
} from './infrastructure/mongo/demarcacao.schema';
import { EstomasController } from './presentation/estomas.controller';
import { DemarcacoesController } from './presentation/demarcacoes.controller';
import { LesaoMongoRepository } from './infrastructure/mongo/lesao-mongo.repository';
import { LesaoMongo, LesaoSchema } from './infrastructure/mongo/lesao.schema';
import { LesoesController } from './presentation/lesoes.controller';
import { ConsultasService } from './application/consultas.service';
import { CONSULTA_REPOSITORY } from './consultas.constants';
import { AreaModuloAvaliacao, VALIDADORES_MODULO } from '../../../../../packages/shared/src/consulta';
import { S3DocumentStorageService } from '../documentos/infrastructure/storage/s3-document-storage.service';
import { ModulosAvaliacaoRegistry } from './domain/modulos-avaliacao.registry';
import { CONSULTA_ANEXO_STORAGE } from './consultas.constants';
import { ConsultaMongoRepository } from './infrastructure/mongo/consulta-mongo.repository';
import {
  AdendoConsultaMongo,
  AdendoConsultaSchema,
  AnexoConsultaMongo,
  AnexoConsultaSchema,
  ConsultaMongo,
  ConsultaSchema,
} from './infrastructure/mongo/consulta.schema';
import { ConsultasController } from './presentation/consultas.controller';

@Module({
  imports: [
    ConfigModule,
    MongooseModule.forFeature([
      { name: ConsultaMongo.name, schema: ConsultaSchema },
      { name: AdendoConsultaMongo.name, schema: AdendoConsultaSchema },
      { name: AnexoConsultaMongo.name, schema: AnexoConsultaSchema },
      { name: LesaoMongo.name, schema: LesaoSchema },
      // R2e: a coleção antiga `consentimentos_imagem` NÃO é apagada (fica no banco), mas deixa de ser usada.
      { name: ConsentimentoPacienteMongo.name, schema: ConsentimentoPacienteSchema },
      { name: AnexoTermoConsentimentoMongo.name, schema: AnexoTermoConsentimentoSchema },
      { name: EstomaMongo.name, schema: EstomaSchema },
      { name: DemarcacaoMongo.name, schema: DemarcacaoSchema },
      { name: AdendoDemarcacaoMongo.name, schema: AdendoDemarcacaoSchema },
      { name: AnexoDemarcacaoMongo.name, schema: AnexoDemarcacaoSchema },
      { name: AuditLogMongo.name, schema: AuditLogSchema },
      { name: UserMongo.name, schema: UserSchema },
    ]),
    PacientesModule,
    CobrancasModule,
    ProdutosModule,
  ],
  controllers: [ConsultasController, LesoesController, ConsentimentosPacienteController, EstomasController, DemarcacoesController],
  providers: [
    ConsultasService,
    LesoesService,
    EstomasService,
    DemarcacoesService,
    PendenciasService,
    JwtAuthGuard,
    RolesGuard,
    // Módulos da Avaliação com conteúdo: IU e incontinência anal (5b), ferida (5c). Ostomia (5d).
    {
      provide: ModulosAvaliacaoRegistry,
      useFactory: () =>
        new ModulosAvaliacaoRegistry(
          (Object.entries(VALIDADORES_MODULO) as Array<[AreaModuloAvaliacao, (d: unknown) => string[]]>).map(([area, validar]) => ({ area, validar })),
        ),
    },
    // Anexos da consulta: SÓ o storage R2 do módulo documentos é reaproveitado (o módulo documentos não é alterado).
    S3DocumentStorageService,
    { provide: CONSULTA_ANEXO_STORAGE, useExisting: S3DocumentStorageService },
    { provide: CONSULTA_REPOSITORY, useClass: ConsultaMongoRepository },
    { provide: LESAO_REPOSITORY, useClass: LesaoMongoRepository },
    { provide: CONSENTIMENTO_PACIENTE_REPOSITORY, useClass: ConsentimentoPacienteMongoRepository },
    ConsentimentosPacienteService,
    { provide: ESTOMA_REPOSITORY, useClass: EstomaMongoRepository },
    { provide: DEMARCACAO_REPOSITORY, useClass: DemarcacaoMongoRepository },
    { provide: AUDIT_LOG_REPOSITORY, useClass: AuditLogMongoRepository },
    { provide: USER_REPOSITORY, useClass: UserMongoRepository },
  ],
  exports: [ConsultasService],
})
export class ConsultasModule {}
