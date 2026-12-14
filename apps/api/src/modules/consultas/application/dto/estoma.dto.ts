import { IsIn, IsInt, IsMongoId, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';
import {
  CONSTRUCOES_ESTOMA,
  ConstrucaoEstoma,
  DIVERGENCIAS_DEMARCACAO,
  DivergenciaDemarcacao,
  ESTOMA_TEXTO_MAX,
  PERMANENCIAS_ESTOMA,
  PermanenciaEstoma,
  TIPOS_ESTOMA,
  TipoEstoma,
} from '../../../../../../../packages/shared/src/consulta';

// As regras condicionais (texto só em OUTRA, data fora do futuro) ficam no validador compartilhado
// (validarIdentificacaoEstoma), aplicado pelo serviço — a web usa o mesmo.
export class IdentificacaoEstomaDto {
  @IsIn(TIPOS_ESTOMA) tipo!: TipoEstoma;
  @IsOptional() @IsString() @MaxLength(ESTOMA_TEXTO_MAX) tipoOutra?: string;
  @IsIn(PERMANENCIAS_ESTOMA) permanencia!: PermanenciaEstoma;
  @IsIn(CONSTRUCOES_ESTOMA) construcao!: ConstrucaoEstoma;
  @IsOptional() @IsString() @MaxLength(ESTOMA_TEXTO_MAX) construcaoOutra?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dataCirurgia deve ser AAAA-MM-DD' }) dataCirurgia?: string;
  @IsString() @MaxLength(ESTOMA_TEXTO_MAX) localizacao!: string;
}

export class CreateEstomaDto extends IdentificacaoEstomaDto {
  @IsOptional() @IsString() clinicaId?: string;
  @IsMongoId() pacienteId!: string;
  /** Demarcação pré-operatória ASSINADA do mesmo paciente (opcional). */
  @IsOptional() @IsMongoId() demarcacaoId?: string;
  @IsOptional() @IsString() @MaxLength(ESTOMA_TEXTO_MAX) localFinal?: string;
  @IsOptional() @IsIn(DIVERGENCIAS_DEMARCACAO) divergeDaDemarcacao?: DivergenciaDemarcacao;
  @IsOptional() @IsString() @MaxLength(ESTOMA_TEXTO_MAX) divergenciaDescricao?: string;
}

/** Correção de tipo/permanência/construção/localização/data da cirurgia: versionada (autor, data, motivo, valores anteriores). */
export class CorrigirEstomaDto extends IdentificacaoEstomaDto {
  @IsOptional() @IsString() clinicaId?: string;
  @IsString() @MinLength(10, { message: 'Explique o motivo da correção (mínimo de 10 caracteres).' }) @MaxLength(1000) motivo!: string;
  /** Versão que o enfermeiro estava vendo (controle otimista: outra correção no meio -> 409). */
  @IsInt() @Min(1) versao!: number;
}
