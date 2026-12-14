import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';
import {
  CONSTRUCOES_ESTOMA,
  DIVERGENCIAS_DEMARCACAO,
  PERMANENCIAS_ESTOMA,
  STATUS_ESTOMA,
  TIPOS_ESTOMA,
} from '../../../../../../../packages/shared/src/consulta';

export type EstomaDocument = HydratedDocument<EstomaMongo>;

// Estomas do paciente (etapa 5d). Nunca apagados: status muda só pela assinatura de consulta; correções versionadas.
@Schema({ collection: 'estomas', versionKey: false })
export class EstomaMongo {
  @Prop({ required: true, index: true })
  clinicaId!: string;

  @Prop({ required: true })
  pacienteId!: string;

  @Prop({ required: true, min: 1 })
  numero!: number;

  @Prop({ required: true, enum: TIPOS_ESTOMA })
  tipo!: string;

  @Prop()
  tipoOutra?: string;

  @Prop({ required: true, enum: PERMANENCIAS_ESTOMA })
  permanencia!: string;

  @Prop({ required: true, enum: CONSTRUCOES_ESTOMA })
  construcao!: string;

  @Prop()
  construcaoOutra?: string;

  @Prop()
  dataCirurgia?: string;

  @Prop({ required: true })
  localizacao!: string;

  @Prop({ required: true, enum: STATUS_ESTOMA, default: 'ATIVO' })
  status!: string;

  @Prop()
  motivoEncerramento?: string;

  @Prop()
  statusConsultaId?: string;

  @Prop()
  statusAlteradoEm?: Date;

  @Prop()
  statusAlteradoPor?: string;

  @Prop()
  demarcacaoId?: string;

  @Prop()
  localFinal?: string;

  @Prop({ enum: DIVERGENCIAS_DEMARCACAO })
  divergeDaDemarcacao?: string;

  @Prop()
  divergenciaDescricao?: string;

  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
  correcoes!: Record<string, unknown>[];

  @Prop({ required: true, default: 1 })
  versao!: number;

  @Prop({ required: true })
  criadoPor!: string;

  @Prop({ default: Date.now, immutable: true })
  criadoEm!: Date;

  @Prop({ default: Date.now })
  atualizadoEm!: Date;
}

export const EstomaSchema = SchemaFactory.createForClass(EstomaMongo);
// Número sequencial por paciente, sem corrida: duas inserções com o mesmo número -> E11000 (o serviço tenta o próximo).
EstomaSchema.index({ pacienteId: 1, numero: 1 }, { unique: true });
EstomaSchema.index({ clinicaId: 1, pacienteId: 1, status: 1 });
