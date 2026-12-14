import { IsIn, IsInt, IsMongoId, IsNotEmpty, IsObject, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';

// O conteúdo (data, posições, locais, fotos) é validado pelo validador COMPARTILHADO (validarConteudoDemarcacao), o mesmo da web.
export class CreateDemarcacaoDto {
  @IsOptional() @IsString() clinicaId?: string;
  @IsMongoId() pacienteId!: string;
  @IsObject() conteudo!: Record<string, unknown>;
}

export class UpdateDemarcacaoDto {
  @IsOptional() @IsString() clinicaId?: string;
  @IsObject() conteudo!: Record<string, unknown>;
  /** Versão lida pela tela; divergente -> 409 (alterada em outra tela), nada é sobrescrito. */
  @IsInt() @Min(1) versao!: number;
}

export class AssinarDemarcacaoDto {
  /** Versão cujo conteúdo será selado; divergente -> 409. */
  @IsInt() @Min(1) versao!: number;
}

export class CreateAdendoDemarcacaoDto {
  @IsString() @MinLength(10, { message: 'Explique o motivo do adendo (mínimo de 10 caracteres).' }) @MaxLength(1000) motivo!: string;
  @IsString() @IsNotEmpty() @MaxLength(20000) texto!: string;
}

export const MIME_FOTO_DEMARCACAO = ['image/jpeg', 'image/png'] as const;

/** Upload de foto do local demarcado: só JPG/PNG e só com consentimento de imagem vigente. */
export class PresignAnexoDemarcacaoDto {
  @IsIn(MIME_FOTO_DEMARCACAO) mimeType!: (typeof MIME_FOTO_DEMARCACAO)[number];
  @IsInt() @Min(1) tamanho!: number;
  @Matches(/^[a-f0-9]{64}$/i) hash!: string;
}
