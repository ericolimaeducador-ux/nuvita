import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { FINALIDADE_COMPARTILHAMENTO_COMERCIAL } from '../../../../../packages/shared/src/consulta';

export type ConsentimentoComercialDocument = HydratedDocument<ConsentimentoComercialMongo>;

// Direito 9 (etapa 5d). Ausente por padrão. Revogado, nunca removido.
@Schema({ collection: 'consentimentos_comercial', versionKey: false })
export class ConsentimentoComercialMongo {
  @Prop({ required: true, index: true })
  clinicaId!: string;

  @Prop({ required: true })
  pacienteId!: string;

  @Prop({ required: true, enum: [FINALIDADE_COMPARTILHAMENTO_COMERCIAL], default: FINALIDADE_COMPARTILHAMENTO_COMERCIAL })
  finalidade!: string;

  @Prop({ required: true })
  obtidoEm!: Date;

  @Prop({ required: true })
  registradoPor!: string;

  /** A quem o paciente autorizou (texto). */
  @Prop({ required: true })
  destinatario!: string;

  @Prop({ type: Date, default: null })
  revogadoEm!: Date | null;

  @Prop({ type: String, default: null })
  revogadoPor!: string | null;

  @Prop({ default: Date.now, immutable: true })
  criadoEm!: Date;
}

export const ConsentimentoComercialSchema = SchemaFactory.createForClass(ConsentimentoComercialMongo);
ConsentimentoComercialSchema.index({ clinicaId: 1, pacienteId: 1, criadoEm: -1 });
// No máximo UM consentimento vigente (não revogado) por paciente, sem corrida: o segundo registro simultâneo -> E11000.
ConsentimentoComercialSchema.index(
  { clinicaId: 1, pacienteId: 1 },
  { unique: true, partialFilterExpression: { revogadoEm: { $type: 'null' } }, name: 'consentimento_comercial_vigente_unico' },
);
