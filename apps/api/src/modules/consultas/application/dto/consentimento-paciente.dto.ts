import { IsEnum, IsIn, IsInt, IsISO8601, IsMongoId, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { FinalidadeConsentimento, MIME_TERMO_CONSENTIMENTO } from '../../../../../../../packages/shared/src/consulta';
import { MAX_DOCUMENT_SIZE_BYTES } from '../../../documentos/documentos.constants';

export class ConsentimentosPacienteQueryDto {
  @IsOptional() @IsString() clinicaId?: string;
  @IsMongoId() pacienteId!: string;
}

/** Termo assinado: foto ou PDF, no limite de tamanho do módulo de documentos; SHA-256 assinado na URL de envio. */
export class PresignTermoConsentimentoDto {
  @IsOptional() @IsString() clinicaId?: string;
  @IsMongoId() pacienteId!: string;
  @IsIn(MIME_TERMO_CONSENTIMENTO) mimeType!: (typeof MIME_TERMO_CONSENTIMENTO)[number];
  @IsInt() @Min(1) @Max(MAX_DOCUMENT_SIZE_BYTES) tamanho!: number;
  @Matches(/^[a-f0-9]{64}$/i) hash!: string;
}

export class RegistrarConsentimentoPacienteDto {
  @IsOptional() @IsString() clinicaId?: string;
  @IsMongoId() pacienteId!: string;
  @IsEnum(FinalidadeConsentimento) finalidade!: FinalidadeConsentimento;
  /** Tem de ser a versão VIGENTE do termo da finalidade (o que o paciente assinou agora). */
  @IsString() @IsNotEmpty() @MaxLength(60) versaoTermo!: string;
  /** Quando o paciente assinou (não pode ser no futuro). */
  @IsISO8601({ strict: true }) obtidoEm!: string;
  /** Termo assinado já confirmado (hash verificado). */
  @IsMongoId() anexoTermoId!: string;
}
