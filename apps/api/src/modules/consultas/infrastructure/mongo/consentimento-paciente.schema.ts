import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { FinalidadeConsentimento } from '../../../../../../../packages/shared/src/consulta';

export type ConsentimentoPacienteDocument = HydratedDocument<ConsentimentoPacienteMongo>;
export type AnexoTermoConsentimentoDocument = HydratedDocument<AnexoTermoConsentimentoMongo>;

// R2e — consentimento por finalidade e versão do termo. Nunca removido: revogado (paciente) ou substituído (renovação).
@Schema({ collection: 'consentimentos_paciente', versionKey: false })
export class ConsentimentoPacienteMongo {
  @Prop({ required: true, index: true }) clinicaId!: string;
  @Prop({ required: true }) pacienteId!: string;
  @Prop({ required: true, enum: Object.values(FinalidadeConsentimento) }) finalidade!: string;
  @Prop({ required: true }) versaoTermo!: string;
  @Prop({ required: true }) obtidoEm!: Date;
  @Prop({ required: true }) registradoPor!: string;
  @Prop({ required: true }) anexoTermoId!: string;
  @Prop({ type: Date, default: null }) revogadoEm!: Date | null;
  @Prop({ type: String, default: null }) revogadoPor!: string | null;
  @Prop({ type: Date, default: null }) substituidoEm!: Date | null;
  @Prop({ type: String, default: null }) substituidoPor!: string | null;
  @Prop({ default: Date.now, immutable: true }) criadoEm!: Date;
}

export const ConsentimentoPacienteSchema = SchemaFactory.createForClass(ConsentimentoPacienteMongo);
ConsentimentoPacienteSchema.index({ clinicaId: 1, pacienteId: 1, criadoEm: -1 });
// No máximo UM consentimento aberto por paciente E finalidade, sem corrida (o segundo registro simultâneo -> E11000).
// ATENÇÃO produção: autoIndex só roda em dev — criar este índice manualmente no Atlas/VPS (ver PROGRESS, R2e).
ConsentimentoPacienteSchema.index(
  { clinicaId: 1, pacienteId: 1, finalidade: 1 },
  {
    unique: true,
    partialFilterExpression: { revogadoEm: { $type: 'null' }, substituidoEm: { $type: 'null' } },
    name: 'consentimento_paciente_aberto_unico',
  },
);

@Schema({ collection: 'consentimentos_paciente_anexos', versionKey: false })
export class AnexoTermoConsentimentoMongo {
  @Prop({ required: true, index: true }) clinicaId!: string;
  @Prop({ required: true }) pacienteId!: string;
  @Prop({ required: true }) url!: string;
  @Prop({ required: true }) hash!: string;
  @Prop({ required: true }) mimeType!: string;
  @Prop({ required: true }) tamanho!: number;
  @Prop({ required: true }) enviadoPor!: string;
  @Prop({ type: Date, default: null }) confirmadoEm!: Date | null;
  @Prop() hashVerificado?: boolean;
  @Prop({ default: Date.now, immutable: true }) criadoEm!: Date;
}

export const AnexoTermoConsentimentoSchema = SchemaFactory.createForClass(AnexoTermoConsentimentoMongo);
