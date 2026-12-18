// R2e — consentimento do paciente por finalidade e versão do termo (decisões do Erico, 18/12/2026).
// Regra compartilhada (finalidades, versões, situação): packages/shared/src/consulta/consentimentos.ts.
//
// - Só ENFERMEIRO da clínica (conteúdo ligado ao cuidado; ADMIN/SECRETARIA/SUPER_ADMIN não acessam), como era a 5c.
// - Sem termo assinado anexado e confirmado (hash verificado no servidor, mesmo fluxo da R2a), não há registro.
// - Registro sempre na versão VIGENTE do termo. Se já há um aberto que pede renovação, o novo o SUBSTITUI (nada é apagado);
//   se o aberto ainda está vigente, 409 (revogue antes, se for o caso).
// - Revogar encerra; o que já foi registrado (fotos no prontuário) continua — só fotos NOVAS ficam bloqueadas.
// - Auditoria sem dado clínico: ids, finalidade, versão.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AuthTokenPayload, Papel } from '../../../../../../packages/shared/src/auth';
import {
  FinalidadeConsentimento,
  SituacaoConsentimento,
  VersaoTermoConsentimento,
  situacaoConsentimento,
  versaoVigenteTermo,
} from '../../../../../../packages/shared/src/consulta';
import { resolveTenantClinicaId } from '../../../common/tenancy/resolve-clinica-id';
import { AUDIT_LOG_REPOSITORY } from '../../auth/auth.constants';
import { AuditLogRepository } from '../../auth/application/ports/audit-log.repository';
import { AuditEvent } from '../../auth/domain/audit-event.enum';
import { DocumentStorage } from '../../documentos/application/ports/document-storage';
import { DOCUMENT_ACCESS_URL_TTL_SECONDS } from '../../documentos/documentos.constants';
import { PacientesService } from '../../pacientes/application/pacientes.service';
import { CONSENTIMENTO_PACIENTE_REPOSITORY, CONSULTA_ANEXO_STORAGE } from '../consultas.constants';
import { AnexoTermoConsentimento, ConsentimentoPaciente } from '../domain/consentimento-paciente.entity';
import { ConsentimentosPacienteQueryDto, PresignTermoConsentimentoDto, RegistrarConsentimentoPacienteDto } from './dto/consentimento-paciente.dto';
import { AnexoRecusadoError, chaveDefinitiva, verificarEFixarAnexo } from './integridade-anexo';
import { ConsentimentoPacienteRepository } from './ports/consentimento-paciente.repository';

export interface ConsentimentoRequestContext {
  user: AuthTokenPayload;
  ip: string;
  userAgent: string;
}

export type ConsentimentoPublico = ConsentimentoPaciente & { situacao: SituacaoConsentimento };
export type AnexoTermoPublico = Omit<AnexoTermoConsentimento, 'url'>;

export interface QuadroConsentimentos {
  finalidades: Array<{ finalidade: FinalidadeConsentimento; versaoVigente: VersaoTermoConsentimento; atual: ConsentimentoPublico | null }>;
  historico: ConsentimentoPublico[];
}

const EXTENSAO: Record<string, string> = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png' };

@Injectable()
export class ConsentimentosPacienteService {
  private readonly logger = new Logger(ConsentimentosPacienteService.name);

  constructor(
    @Inject(CONSENTIMENTO_PACIENTE_REPOSITORY) private readonly repo: ConsentimentoPacienteRepository,
    @Inject(CONSULTA_ANEXO_STORAGE) private readonly storage: DocumentStorage,
    @Inject(AUDIT_LOG_REPOSITORY) private readonly auditLogs: AuditLogRepository,
    private readonly pacientesService: PacientesService,
  ) {}

  // ---------------- leitura ----------------

  async listar(query: ConsentimentosPacienteQueryDto, context: ConsentimentoRequestContext): Promise<QuadroConsentimentos> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, query.clinicaId);
    await this.assertPacienteDaClinica(clinicaId, query.pacienteId);
    const historico = (await this.repo.listar(clinicaId, query.pacienteId)).map(publico);
    const finalidades = Object.values(FinalidadeConsentimento).map((finalidade) => ({
      finalidade,
      versaoVigente: versaoVigenteTermo(finalidade),
      // O mais recente ainda aberto (vigente ou pedindo renovação).
      atual: historico.find((c) => c.finalidade === finalidade && !c.revogadoEm && !c.substituidoEm) ?? null,
    }));
    return { finalidades, historico };
  }

  /** Consentimento VIGENTE para a finalidade? (consulta silenciosa; quem recusa audita no próprio fluxo). */
  async vigente(clinicaId: string, pacienteId: string, finalidade: FinalidadeConsentimento): Promise<boolean> {
    const aberto = await this.repo.aberto(clinicaId, pacienteId, finalidade);
    return !!aberto && situacaoConsentimento(aberto) === SituacaoConsentimento.VIGENTE;
  }

  // ---------------- termo assinado (anexo) ----------------

  async criarUploadTermo(dto: PresignTermoConsentimentoDto, context: ConsentimentoRequestContext) {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, dto.clinicaId);
    await this.assertPacienteDaClinica(clinicaId, dto.pacienteId);
    const hash = dto.hash.toLowerCase();
    const key = `${clinicaId}/consentimentos/${dto.pacienteId}/${randomUUID()}${EXTENSAO[dto.mimeType] ?? ''}`;
    const presigned = await this.storage.createUploadUrl({ key, mimeType: dto.mimeType, tamanho: dto.tamanho, hash });
    const anexo = await this.repo.criarAnexo({
      clinicaId,
      pacienteId: dto.pacienteId,
      url: presigned.privateUrl,
      hash,
      mimeType: dto.mimeType,
      tamanho: dto.tamanho,
      enviadoPor: context.user.sub,
    });
    await this.audit(AuditEvent.CONSENTIMENTO_TERMO_UPLOAD_URL_CREATED, context, { clinicaId, pacienteId: dto.pacienteId, anexoId: anexo.id });
    return {
      anexo: anexoPublico(anexo),
      uploadUrl: presigned.uploadUrl,
      expiresInSeconds: presigned.expiresInSeconds,
      requiredHeaders: { 'Content-Type': dto.mimeType, 'x-amz-meta-sha256': hash },
    };
  }

  async confirmarUploadTermo(anexoId: string, clinicaIdQuery: string | undefined, context: ConsentimentoRequestContext): Promise<AnexoTermoPublico> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, clinicaIdQuery);
    const anexo = await this.repo.findAnexo(clinicaId, anexoId);
    if (!anexo) throw new NotFoundException('Termo nao encontrado.');
    if (anexo.confirmadoEm) return anexoPublico(anexo);
    let definitiva: string;
    try {
      definitiva = await verificarEFixarAnexo(
        this.storage,
        this.logger,
        anexo,
        chaveDefinitiva(`${clinicaId}/consentimentos/${anexo.pacienteId}`, anexo.id, EXTENSAO[anexo.mimeType] ?? ''),
      );
    } catch (erro) {
      if (erro instanceof AnexoRecusadoError) {
        await this.audit(AuditEvent.CONSENTIMENTO_TERMO_RECUSADO, context, { clinicaId, pacienteId: anexo.pacienteId, anexoId, motivo: erro.motivo });
      }
      throw erro;
    }
    const confirmado = await this.repo.confirmarAnexo(clinicaId, anexoId, { confirmadoEm: new Date(), url: definitiva });
    const final = confirmado ?? (await this.repo.findAnexo(clinicaId, anexoId));
    if (!final?.confirmadoEm) throw new NotFoundException('Termo nao encontrado.');
    if (confirmado) await this.audit(AuditEvent.CONSENTIMENTO_TERMO_CONFIRMADO, context, { clinicaId, pacienteId: anexo.pacienteId, anexoId, hashVerificado: true });
    return anexoPublico(final);
  }

  async urlTermo(anexoId: string, clinicaIdQuery: string | undefined, context: ConsentimentoRequestContext) {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, clinicaIdQuery);
    const anexo = await this.repo.findAnexo(clinicaId, anexoId);
    if (!anexo || anexo.confirmadoEm == null) throw new NotFoundException('Termo nao encontrado.');
    const accessUrl = await this.storage.createReadUrl(anexo.url, DOCUMENT_ACCESS_URL_TTL_SECONDS, `termo-consentimento${EXTENSAO[anexo.mimeType] ?? ''}`);
    await this.audit(AuditEvent.CONSENTIMENTO_TERMO_VIEW_URL_CREATED, context, { clinicaId, pacienteId: anexo.pacienteId, anexoId });
    return { url: accessUrl, expiresInSeconds: DOCUMENT_ACCESS_URL_TTL_SECONDS };
  }

  // ---------------- registro / revogação ----------------

  async registrar(dto: RegistrarConsentimentoPacienteDto, context: ConsentimentoRequestContext): Promise<ConsentimentoPublico> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, dto.clinicaId);
    await this.assertPacienteDaClinica(clinicaId, dto.pacienteId);

    const obtidoEm = new Date(dto.obtidoEm);
    if (Number.isNaN(obtidoEm.getTime()) || obtidoEm.getTime() > Date.now() + 60_000) throw new BadRequestException('obtidoEm invalido (no futuro).');
    const vigente = versaoVigenteTermo(dto.finalidade);
    if (dto.versaoTermo !== vigente.versao) {
      throw new UnprocessableEntityException(`Versao do termo desatualizada: a vigente e ${vigente.versao}. Colete a assinatura no termo vigente.`);
    }
    const anexo = await this.repo.findAnexo(clinicaId, dto.anexoTermoId);
    if (!anexo || anexo.pacienteId !== dto.pacienteId) throw new UnprocessableEntityException('Termo assinado nao encontrado para este paciente.');
    if (!anexo.confirmadoEm) throw new UnprocessableEntityException('Termo assinado ainda nao confirmado: conclua o envio do arquivo.');

    const aberto = await this.repo.aberto(clinicaId, dto.pacienteId, dto.finalidade);
    if (aberto && situacaoConsentimento(aberto) === SituacaoConsentimento.VIGENTE) {
      throw new ConflictException('Ja existe consentimento vigente para esta finalidade. Revogue-o antes de registrar outro.');
    }
    const agora = new Date();
    let criado: ConsentimentoPaciente;
    try {
      criado = await this.repo.criar(
        {
          clinicaId,
          pacienteId: dto.pacienteId,
          finalidade: dto.finalidade,
          versaoTermo: dto.versaoTermo,
          obtidoEm,
          registradoPor: context.user.sub,
          anexoTermoId: anexo.id,
        },
        aberto ? { id: aberto.id, por: context.user.sub, em: agora } : undefined,
      );
    } catch (erro) {
      if ((erro as { code?: number }).code === 11000) throw new ConflictException('Ja existe consentimento aberto para esta finalidade.');
      throw erro;
    }
    await this.audit(AuditEvent.CONSENTIMENTO_PACIENTE_REGISTRADO, context, {
      clinicaId,
      pacienteId: dto.pacienteId,
      consentimentoId: criado.id,
      finalidade: dto.finalidade,
      versaoTermo: dto.versaoTermo,
      anexoTermoId: anexo.id,
      ...(aberto ? { substituiu: aberto.id } : {}),
    });
    return publico(criado);
  }

  async revogar(id: string, clinicaIdQuery: string | undefined, context: ConsentimentoRequestContext): Promise<ConsentimentoPublico> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, clinicaIdQuery);
    const revogado = await this.repo.revogar(clinicaId, id, context.user.sub, new Date());
    if (!revogado) throw new NotFoundException('Consentimento aberto nao encontrado.');
    await this.audit(AuditEvent.CONSENTIMENTO_PACIENTE_REVOGADO, context, {
      clinicaId,
      pacienteId: revogado.pacienteId,
      consentimentoId: id,
      finalidade: revogado.finalidade,
    });
    return publico(revogado);
  }

  // ---------------- internos ----------------

  private assertEnfermeiro(user: AuthTokenPayload): void {
    if (user.papel !== Papel.ENFERMEIRO) throw new ForbiddenException('Somente enfermeiros acessam os consentimentos do paciente.');
  }

  private async assertPacienteDaClinica(clinicaId: string, pacienteId: string): Promise<void> {
    if ((await this.pacientesService.classificacoesDoPaciente(clinicaId, pacienteId)) === null) throw new NotFoundException('Paciente nao encontrado.');
  }

  private async audit(event: AuditEvent, context: ConsentimentoRequestContext, metadata: Record<string, unknown>): Promise<void> {
    await this.auditLogs.create({ event, userId: context.user.sub, email: context.user.email, ip: context.ip, userAgent: context.userAgent, metadata });
  }
}

function publico(c: ConsentimentoPaciente): ConsentimentoPublico {
  return { ...c, situacao: situacaoConsentimento(c) };
}

function anexoPublico(a: AnexoTermoConsentimento): AnexoTermoPublico {
  const { url: _url, ...resto } = a;
  void _url;
  return resto;
}
