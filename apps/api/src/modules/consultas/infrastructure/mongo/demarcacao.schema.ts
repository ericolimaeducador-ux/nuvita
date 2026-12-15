import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';
import { StatusDemarcacao } from '../../domain/demarcacao.entity';

export type DemarcacaoDocument = HydratedDocument<DemarcacaoMongo>;
export type AdendoDemarcacaoDocument = HydratedDocument<AdendoDemarcacaoMongo>;
export type AnexoDemarcacaoDocument = HydratedDocument<AnexoDemarcacaoMongo>;

// Demarcação pré-operatória (etapa 5d). Registro clínico assinado e travado; correção só por adendo; nada é apagado.
@Schema({ collection: 'demarcacoes_estoma', versionKey: false })
export class DemarcacaoMongo {
  @Prop({ required: true, index: true })
  clinicaId!: string;

  @Prop({ required: true })
  pacienteId!: string;

  @Prop({ required: true })
  realizadaPor!: string;

  @Prop({ required: true, enum: Object.values(StatusDemarcacao), default: StatusDemarcacao.RASCUNHO })
  status!: StatusDemarcacao;

  @Prop({ default: 1, min: 1 })
  versao!: number;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  conteudo!: Record<string, unknown>;

  @Prop({ type: MongooseSchema.Types.Mixed })
  assinatura?: Record<string, unknown>;

  // R2a: manifesto das fotos confirmadas na assinatura (entra no selo).
  @Prop({ type: [MongooseSchema.Types.Mixed], default: undefined })
  manifestoAnexos?: Record<string, unknown>[];

  @Prop()
  auditoriaAssinaturaPendente?: boolean;

  @Prop({ default: Date.now, immutable: true })
  criadoEm!: Date;

  @Prop({ default: Date.now })
  atualizadoEm!: Date;
}

export const DemarcacaoSchema = SchemaFactory.createForClass(DemarcacaoMongo);
DemarcacaoSchema.index({ clinicaId: 1, pacienteId: 1, criadoEm: -1 });

@Schema({ collection: 'demarcacoes_estoma_adendos', versionKey: false })
export class AdendoDemarcacaoMongo {
  @Prop({ required: true })
  demarcacaoId!: string;

  @Prop({ required: true, index: true })
  clinicaId!: string;

  @Prop({ required: true, min: 1 })
  numero!: number;

  @Prop({ required: true })
  autorId!: string;

  @Prop({ required: true })
  motivo!: string;

  @Prop({ required: true })
  texto!: string;

  @Prop({ default: Date.now, immutable: true })
  criadoEm!: Date;
}

export const AdendoDemarcacaoSchema = SchemaFactory.createForClass(AdendoDemarcacaoMongo);
AdendoDemarcacaoSchema.index({ demarcacaoId: 1, numero: 1 }, { unique: true });

// Fotos dos locais demarcados. Coleção própria, sem rota de exclusão. Só imagem. Reaproveita o storage R2 do módulo documentos.
@Schema({ collection: 'demarcacoes_estoma_anexos', versionKey: false })
export class AnexoDemarcacaoMongo {
  @Prop({ required: true, index: true })
  clinicaId!: string;

  @Prop({ required: true })
  demarcacaoId!: string;

  @Prop({ required: true })
  pacienteId!: string;

  @Prop({ required: true, enum: ['image/jpeg', 'image/png'] })
  mimeType!: string;

  @Prop({ required: true, min: 1 })
  tamanho!: number;

  @Prop({ required: true })
  hash!: string;

  @Prop({ required: true })
  url!: string;

  @Prop({ required: true })
  enviadoPor!: string;

  @Prop({ type: Date, default: null })
  confirmadoEm!: Date | null;

  // R2a: SHA-256 recalculado no servidor sobre a cópia definitiva.
  @Prop()
  hashVerificado?: boolean;

  @Prop({ default: Date.now, immutable: true })
  criadoEm!: Date;
}

export const AnexoDemarcacaoSchema = SchemaFactory.createForClass(AnexoDemarcacaoMongo);
AnexoDemarcacaoSchema.index({ clinicaId: 1, demarcacaoId: 1, criadoEm: 1 });
