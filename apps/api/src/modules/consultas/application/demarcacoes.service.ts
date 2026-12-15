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
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { AuthTokenPayload, Papel } from '../../../../../../packages/shared/src/auth';
import { fotosDaDemarcacao, validarConteudoDemarcacao } from '../../../../../../packages/shared/src/consulta';
import { ClassificacaoArea } from '../../../../../../packages/shared/src/paciente';
import { AppConfigService } from '../../../common/security/config.service';
import { resolveTenantClinicaId } from '../../../common/tenancy/resolve-clinica-id';
import { AUDIT_LOG_REPOSITORY, USER_REPOSITORY } from '../../auth/auth.constants';
import { AuditLogRepository } from '../../auth/application/ports/audit-log.repository';
import { UserRepository } from '../../auth/application/ports/user.repository';
import { AuditEvent } from '../../auth/domain/audit-event.enum';
import { DocumentStorage } from '../../documentos/application/ports/document-storage';
import { DOCUMENT_ACCESS_URL_TTL_SECONDS, MAX_DOCUMENT_SIZE_BYTES } from '../../documentos/documentos.constants';
import { PacientesService } from '../../pacientes/application/pacientes.service';
import { CONSULTA_ANEXO_STORAGE, DEMARCACAO_REPOSITORY } from '../consultas.constants';
import { AdendoDemarcacao, AnexoDemarcacao, ConteudoDemarcacao, Demarcacao, StatusDemarcacao } from '../domain/demarcacao.entity';
import { stableStringify } from './consultas.service';
import {
  AssinarDemarcacaoDto,
  CreateAdendoDemarcacaoDto,
  CreateDemarcacaoDto,
  PresignAnexoDemarcacaoDto,
  UpdateDemarcacaoDto,
} from './dto/demarcacao.dto';
import { PacienteQueryDto } from './dto/lesao.dto';
import { AnexoRecusadoError, chaveDefinitiva, manifestoAnexos, verificarEFixarAnexo } from './integridade-anexo';
import { LesoesService } from './lesoes.service';
import { DemarcacaoRepository } from './ports/demarcacao.repository';

export interface DemarcacaoRequestContext {
  ip: string;
  userAgent: string;
  user: AuthTokenPayload;
}

export type IntegridadeDemarcacao = 'VALIDA' | 'FALHA';
export type DemarcacaoLida = Demarcacao & { integridade?: IntegridadeDemarcacao };
export type AnexoDemarcacaoPublico = Omit<AnexoDemarcacao, 'url'>;

const MSG_ALTERADA_EM_OUTRA_TELA = 'A demarcacao foi alterada em outra tela';
const TENTATIVAS_ADENDO = 5;
const EXTENSAO_FOTO: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png' };

/**
 * Demarcação pré-operatória do local do estoma (etapa 5d). Mesmo padrão da consulta: selo de integridade (HMAC, NÃO é
 * assinatura digital), trava após assinar (correção só por adendo, só o autor), versão para concorrência otimista.
 * ACESSO: ler = qualquer ENFERMEIRO da clínica (leitura por não autor é auditada); criar/editar/assinar/adendo/fotos =
 * só o autor ENFERMEIRO; ADMIN, SECRETARIA e SUPER_ADMIN sem acesso ao conteúdo clínico. Só para paciente OT.
 * TODO(legal): competência do enfermeiro para demarcação no Brasil NÃO verificada — confirmar a base legal.
 */
@Injectable()
export class DemarcacoesService {
  private readonly logger = new Logger(DemarcacoesService.name);

  constructor(
    @Inject(DEMARCACAO_REPOSITORY) private readonly repo: DemarcacaoRepository,
    @Inject(AUDIT_LOG_REPOSITORY) private readonly auditLogs: AuditLogRepository,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(CONSULTA_ANEXO_STORAGE) private readonly storage: DocumentStorage,
    private readonly configService: AppConfigService,
    private readonly pacientesService: PacientesService,
    private readonly lesoes: LesoesService,
  ) {}

  // ---------------- rascunho (só o autor) ----------------

  async criar(dto: CreateDemarcacaoDto, context: DemarcacaoRequestContext): Promise<Demarcacao> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, dto.clinicaId);
    await this.assertPacienteOstomizado(clinicaId, dto.pacienteId);
    const conteudo = this.validarConteudo(dto.conteudo, false);
    const demarcacao = await this.repo.create({ clinicaId, pacienteId: dto.pacienteId, realizadaPor: context.user.sub, conteudo });
    await this.audit(AuditEvent.DEMARCACAO_CREATED, context, { clinicaId, pacienteId: dto.pacienteId, demarcacaoId: demarcacao.id });
    return demarcacao;
  }

  async atualizarRascunho(id: string, dto: UpdateDemarcacaoDto, context: DemarcacaoRequestContext): Promise<Demarcacao> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, dto.clinicaId);
    const atual = await this.obterOuFalhar(clinicaId, id);
    this.assertAutor(atual, context.user);
    if (atual.status !== StatusDemarcacao.RASCUNHO) throw new ConflictException('Demarcacao assinada: nao pode ser alterada. Use um adendo.');
    if (dto.versao !== atual.versao) throw new ConflictException(MSG_ALTERADA_EM_OUTRA_TELA);
    const conteudo = this.validarConteudo(dto.conteudo, false);
    await this.assertFotosConfirmadas(clinicaId, id, conteudo);
    const atualizada = await this.repo.updateRascunho(clinicaId, id, context.user.sub, dto.versao, conteudo);
    if (!atualizada) await this.conflitoDeGravacao(clinicaId, id);
    await this.audit(AuditEvent.DEMARCACAO_UPDATED, context, { clinicaId, demarcacaoId: id, pacienteId: atual.pacienteId, locais: conteudo.locais.length });
    return atualizada!;
  }

  // ---------------- assinatura (selo + trava) ----------------

  async assinar(id: string, dto: AssinarDemarcacaoDto, clinicaIdQuery: string | undefined, context: DemarcacaoRequestContext): Promise<Demarcacao & { pendencias: Array<'AUDITORIA'> }> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, clinicaIdQuery);
    const atual = await this.obterOuFalhar(clinicaId, id);
    this.assertAutor(atual, context.user);
    if (atual.status !== StatusDemarcacao.RASCUNHO) throw new ConflictException('Demarcacao ja assinada.');
    if (dto.versao !== atual.versao) throw new ConflictException(MSG_ALTERADA_EM_OUTRA_TELA);

    const conteudo = this.validarConteudo(atual.conteudo, true);
    await this.assertFotosConfirmadas(clinicaId, id, conteudo);
    const profissional = await this.users.findById(context.user.sub);
    const coren = profissional?.coren?.trim();
    if (!coren) throw new UnprocessableEntityException('Informe o COREN no seu perfil para assinar a demarcacao.');

    // R2a: manifesto das fotos CONFIRMADAS (SHA-256 verificado no servidor) — entra no selo.
    const anexos = manifestoAnexos(await this.repo.listAnexos(clinicaId, id));
    const selada: Demarcacao = { ...atual, ...(anexos ? { manifestoAnexos: anexos } : {}) };
    const dataAssinatura = new Date();
    const assinada = await this.repo.assinar(
      clinicaId,
      id,
      context.user.sub,
      dto.versao,
      { enfermeiroId: context.user.sub, coren, dataAssinatura, hash: this.hashAssinatura(selada, coren, dataAssinatura) },
      anexos,
    );
    if (!assinada) await this.conflitoDeGravacao(clinicaId, id);

    // A PARTIR DAQUI a assinatura está gravada: falha de auditoria vira pendência persistida, nunca erro.
    const pendencias: Array<'AUDITORIA'> = [];
    let resultado = assinada!;
    try {
      await this.audit(AuditEvent.DEMARCACAO_SIGNED, context, { clinicaId, demarcacaoId: id, pacienteId: resultado.pacienteId });
    } catch (erro) {
      this.logger.error(`Auditoria da assinatura da demarcacao ${id} nao gravada: ${(erro as Error).message}`);
      pendencias.push('AUDITORIA');
      resultado = { ...resultado, auditoriaAssinaturaPendente: true };
      await this.repo.marcarAuditoriaAssinatura(clinicaId, id, true).catch((e: Error) =>
        this.logger.error(`Pendencia de auditoria da demarcacao ${id} nao gravada: ${e.message}`),
      );
    }
    return { ...resultado, pendencias };
  }

  private async conflitoDeGravacao(clinicaId: string, id: string): Promise<never> {
    const agora = await this.repo.findById(clinicaId, id);
    if (agora?.status === StatusDemarcacao.ASSINADA) throw new ConflictException('Demarcacao ja assinada.');
    throw new ConflictException(MSG_ALTERADA_EM_OUTRA_TELA);
  }

  // ---------------- adendo (só o autor, só depois de assinar) ----------------

  /** R2b: regrava a auditoria da assinatura pendente (idempotente; mesmo contrato da consulta; sem conteúdo clínico). */
  async regravarAuditoriaAssinatura(id: string, clinicaIdQuery: string | undefined, context: DemarcacaoRequestContext): Promise<{ demarcacaoId: string; auditoriaPendente: boolean }> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, clinicaIdQuery);
    const demarcacao = await this.obterOuFalhar(clinicaId, id);
    if (demarcacao.status !== StatusDemarcacao.ASSINADA) throw new ConflictException('So demarcacao assinada tem auditoria de assinatura.');
    await this.regravarAuditoriaPendente(demarcacao, context);
    const atual = await this.obterOuFalhar(clinicaId, id);
    return { demarcacaoId: id, auditoriaPendente: atual.auditoriaAssinaturaPendente === true };
  }

  async criarAdendo(id: string, dto: CreateAdendoDemarcacaoDto, clinicaIdQuery: string | undefined, context: DemarcacaoRequestContext): Promise<AdendoDemarcacao> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, clinicaIdQuery);
    const demarcacao = await this.obterOuFalhar(clinicaId, id);
    this.assertAutor(demarcacao, context.user);
    if (demarcacao.status !== StatusDemarcacao.ASSINADA) throw new ConflictException('Adendo so depois da assinatura. Antes disso, edite o rascunho.');

    for (let tentativa = 0; tentativa < TENTATIVAS_ADENDO; tentativa += 1) {
      const numero = (await this.repo.ultimoNumeroAdendo(clinicaId, id)) + 1;
      try {
        const adendo = await this.repo.createAdendo({
          demarcacaoId: id,
          clinicaId,
          numero,
          autorId: context.user.sub,
          motivo: dto.motivo.trim(),
          texto: dto.texto,
        });
        await this.audit(AuditEvent.DEMARCACAO_ADENDO_CREATED, context, { clinicaId, demarcacaoId: id, adendoId: adendo.id, numero });
        return adendo;
      } catch (erro) {
        if ((erro as { code?: number }).code !== 11000) throw erro;
      }
    }
    throw new ConflictException('Muitos adendos simultaneos nesta demarcacao. Tente novamente.');
  }

  // ---------------- leitura (enfermeiros da clínica) ----------------

  async obter(id: string, clinicaIdQuery: string | undefined, context: DemarcacaoRequestContext): Promise<DemarcacaoLida & { adendos: AdendoDemarcacao[] }> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, clinicaIdQuery);
    const demarcacao = await this.obterOuFalhar(clinicaId, id);
    const adendos = await this.repo.listAdendos(clinicaId, id);
    await this.regravarAuditoriaPendente(demarcacao, context);
    if (demarcacao.realizadaPor !== context.user.sub) {
      await this.audit(AuditEvent.DEMARCACAO_VIEWED, context, { clinicaId, demarcacaoId: id, pacienteId: demarcacao.pacienteId, autor: false });
    }
    return { ...(await this.comIntegridade(demarcacao, context)), adendos };
  }

  async listarPorPaciente(query: PacienteQueryDto, context: DemarcacaoRequestContext): Promise<DemarcacaoLida[]> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, query.clinicaId);
    await this.assertPacienteDaClinica(clinicaId, query.pacienteId);
    const lista = await this.repo.listByPaciente(clinicaId, query.pacienteId);
    await this.audit(AuditEvent.DEMARCACAO_LISTED, context, {
      clinicaId,
      pacienteId: query.pacienteId,
      quantidade: lista.length,
      deOutrosEnfermeiros: lista.filter((d) => d.realizadaPor !== context.user.sub).length,
    });
    return Promise.all(lista.map((d) => this.comIntegridade(d, context)));
  }

  /** Selo de integridade (HMAC-SHA256 com segredo do servidor — NÃO é assinatura digital nem ICP-Brasil). */
  verificarIntegridade(d: Demarcacao): IntegridadeDemarcacao | undefined {
    if (d.status !== StatusDemarcacao.ASSINADA || !d.assinatura) return undefined;
    const { coren, dataAssinatura, hash } = d.assinatura;
    const esperado = Buffer.from(this.hashAssinatura(d, coren, new Date(dataAssinatura)), 'utf8');
    const gravado = Buffer.from(String(hash ?? ''), 'utf8');
    return esperado.length === gravado.length && timingSafeEqual(esperado, gravado) ? 'VALIDA' : 'FALHA';
  }

  private async comIntegridade(d: Demarcacao, context: DemarcacaoRequestContext): Promise<DemarcacaoLida> {
    const integridade = this.verificarIntegridade(d);
    if (integridade === 'FALHA') {
      this.logger.error(`Selo de integridade da demarcacao ${d.id} nao confere.`);
      await this.audit(AuditEvent.DEMARCACAO_INTEGRIDADE_FALHA, context, { clinicaId: d.clinicaId, demarcacaoId: d.id, pacienteId: d.pacienteId });
    }
    return integridade ? { ...d, integridade } : d;
  }

  private async regravarAuditoriaPendente(d: Demarcacao, context: DemarcacaoRequestContext): Promise<void> {
    if (!d.auditoriaAssinaturaPendente || !d.assinatura) return;
    try {
      await this.auditLogs.create({
        event: AuditEvent.DEMARCACAO_SIGNED,
        userId: d.assinatura.enfermeiroId,
        ip: context.ip,
        userAgent: context.userAgent,
        metadata: { clinicaId: d.clinicaId, demarcacaoId: d.id, pacienteId: d.pacienteId, regravado: true, lidoPor: context.user.sub },
      });
      await this.repo.marcarAuditoriaAssinatura(d.clinicaId, d.id, false);
    } catch (erro) {
      this.logger.warn(`Auditoria pendente da demarcacao ${d.id} ainda nao regravada: ${(erro as Error).message}`);
    }
  }

  // ---------------- fotos dos locais (consentimento de imagem vigente; mesmas regras da 5c) ----------------

  async criarUploadAnexo(id: string, dto: PresignAnexoDemarcacaoDto, clinicaIdQuery: string | undefined, context: DemarcacaoRequestContext) {
    const { clinicaId, demarcacao } = await this.demarcacaoDoAutorEmRascunho(id, clinicaIdQuery, context);
    await this.assertConsentimentoVigente(clinicaId, demarcacao.pacienteId, context, { demarcacaoId: id });
    if (dto.tamanho > MAX_DOCUMENT_SIZE_BYTES) {
      throw new BadRequestException(`Arquivo acima do limite de ${Math.round(MAX_DOCUMENT_SIZE_BYTES / 1024 / 1024)}MB.`);
    }
    const hash = dto.hash.toLowerCase();
    const key = `${clinicaId}/demarcacoes/${id}/${randomUUID()}${EXTENSAO_FOTO[dto.mimeType] ?? ''}`;
    const presigned = await this.storage.createUploadUrl({ key, mimeType: dto.mimeType, tamanho: dto.tamanho, hash });
    const anexo = await this.repo.createAnexo({
      clinicaId,
      demarcacaoId: id,
      pacienteId: demarcacao.pacienteId,
      mimeType: dto.mimeType,
      tamanho: dto.tamanho,
      hash,
      url: presigned.privateUrl,
      enviadoPor: context.user.sub,
      confirmadoEm: null,
    });
    await this.audit(AuditEvent.DEMARCACAO_ANEXO_UPLOAD_URL_CREATED, context, { clinicaId, demarcacaoId: id, anexoId: anexo.id, mimeType: dto.mimeType, tamanho: dto.tamanho });
    return {
      anexo: this.anexoPublico(anexo),
      uploadUrl: presigned.uploadUrl,
      expiresInSeconds: presigned.expiresInSeconds,
      requiredHeaders: { 'Content-Type': dto.mimeType, 'x-amz-meta-sha256': hash },
    };
  }

  /** R2a: mesma verificação da consulta (cópia definitiva + SHA-256/tamanho/formato conferidos no servidor). */
  async confirmarUploadAnexo(id: string, anexoId: string, clinicaIdQuery: string | undefined, context: DemarcacaoRequestContext): Promise<AnexoDemarcacaoPublico> {
    const { clinicaId, demarcacao } = await this.demarcacaoDoAutorEmRascunho(id, clinicaIdQuery, context);
    const anexo = await this.repo.findAnexo(clinicaId, id, anexoId);
    if (!anexo) throw new NotFoundException('Anexo nao encontrado.');
    if (anexo.confirmadoEm) return this.anexoPublico(anexo);
    // Consentimento revogado entre o presign e a confirmação: a foto não é confirmada.
    await this.assertConsentimentoVigente(clinicaId, demarcacao.pacienteId, context, { demarcacaoId: id, anexoId });
    let definitiva: string;
    try {
      definitiva = await verificarEFixarAnexo(
        this.storage,
        this.logger,
        anexo,
        chaveDefinitiva(`${clinicaId}/demarcacoes/${id}`, anexo.id, EXTENSAO_FOTO[anexo.mimeType] ?? ''),
      );
    } catch (erro) {
      if (erro instanceof AnexoRecusadoError) {
        await this.audit(AuditEvent.DEMARCACAO_ANEXO_RECUSADO, context, { clinicaId, demarcacaoId: id, anexoId, motivo: erro.motivo });
      }
      throw erro;
    }
    const confirmado = await this.repo.confirmarAnexo(clinicaId, id, anexoId, { confirmadoEm: new Date(), url: definitiva });
    if (!confirmado) {
      const atual = await this.repo.findAnexo(clinicaId, id, anexoId);
      if (atual?.confirmadoEm) return this.anexoPublico(atual);
      throw new NotFoundException('Anexo nao encontrado.');
    }
    await this.audit(AuditEvent.DEMARCACAO_ANEXO_CONFIRMED, context, { clinicaId, demarcacaoId: id, anexoId, hashVerificado: true });
    return this.anexoPublico(confirmado);
  }

  async listarAnexos(id: string, clinicaIdQuery: string | undefined, context: DemarcacaoRequestContext): Promise<AnexoDemarcacaoPublico[]> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, clinicaIdQuery);
    await this.obterOuFalhar(clinicaId, id);
    return (await this.repo.listAnexos(clinicaId, id)).filter((a) => a.confirmadoEm != null).map((a) => this.anexoPublico(a));
  }

  /** URL temporária de leitura: quem lê a demarcação. Sempre auditada. */
  async urlAcessoAnexo(id: string, anexoId: string, clinicaIdQuery: string | undefined, context: DemarcacaoRequestContext) {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, clinicaIdQuery);
    const demarcacao = await this.obterOuFalhar(clinicaId, id);
    const anexo = await this.repo.findAnexo(clinicaId, id, anexoId);
    if (!anexo || anexo.confirmadoEm == null) throw new NotFoundException('Anexo nao encontrado.');
    const accessUrl = await this.storage.createReadUrl(anexo.url, DOCUMENT_ACCESS_URL_TTL_SECONDS, `foto-demarcacao${EXTENSAO_FOTO[anexo.mimeType] ?? ''}`);
    await this.audit(AuditEvent.DEMARCACAO_ANEXO_VIEW_URL_CREATED, context, { clinicaId, demarcacaoId: id, anexoId, autor: demarcacao.realizadaPor === context.user.sub });
    return { accessUrl, mimeType: anexo.mimeType, expiresInSeconds: DOCUMENT_ACCESS_URL_TTL_SECONDS };
  }

  // ---------------- internos ----------------

  private async demarcacaoDoAutorEmRascunho(id: string, clinicaIdQuery: string | undefined, context: DemarcacaoRequestContext) {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, clinicaIdQuery);
    const demarcacao = await this.obterOuFalhar(clinicaId, id);
    this.assertAutor(demarcacao, context.user);
    if (demarcacao.status !== StatusDemarcacao.RASCUNHO) throw new ConflictException('Demarcacao assinada: nao recebe fotos novas. Use um adendo.');
    return { clinicaId, demarcacao };
  }

  /** Foto nova exige consentimento de imagem vigente. Recusa auditada (sem dado clínico). */
  private async assertConsentimentoVigente(clinicaId: string, pacienteId: string, context: DemarcacaoRequestContext, meta: Record<string, unknown>): Promise<void> {
    if (await this.lesoes.temConsentimentoImagemVigente(clinicaId, pacienteId)) return;
    await this.audit(AuditEvent.DEMARCACAO_FOTO_RECUSADA_SEM_CONSENTIMENTO, context, { clinicaId, pacienteId, ...meta });
    throw new UnprocessableEntityException('Sem consentimento de imagem vigente para este paciente: registre o consentimento antes de enviar fotos.');
  }

  /** Fotos citadas nos locais têm de ser anexos CONFIRMADOS desta demarcação. */
  private async assertFotosConfirmadas(clinicaId: string, demarcacaoId: string, conteudo: ConteudoDemarcacao): Promise<void> {
    const citadas = new Set(fotosDaDemarcacao(conteudo));
    if (citadas.size === 0) return;
    const confirmados = new Set((await this.repo.listAnexos(clinicaId, demarcacaoId)).filter((a) => a.confirmadoEm != null).map((a) => a.id));
    for (const f of citadas) if (!confirmados.has(f)) throw new BadRequestException('Foto citada no local nao pertence a esta demarcacao.');
  }

  private validarConteudo(v: unknown, paraAssinar: boolean): ConteudoDemarcacao {
    const erros = validarConteudoDemarcacao(v, paraAssinar);
    if (erros.length > 0) throw new BadRequestException(`Dados invalidos da demarcacao (${erros.join('; ')}).`);
    return JSON.parse(JSON.stringify(v)) as ConteudoDemarcacao;
  }

  private anexoPublico(a: AnexoDemarcacao): AnexoDemarcacaoPublico {
    const { url: _privada, ...resto } = a;
    return resto;
  }

  private async obterOuFalhar(clinicaId: string, id: string): Promise<Demarcacao> {
    const d = await this.repo.findById(clinicaId, id);
    if (!d) throw new NotFoundException('Demarcacao nao encontrada.');
    return d;
  }

  private async assertPacienteDaClinica(clinicaId: string, pacienteId: string): Promise<void> {
    if ((await this.pacientesService.classificacoesDoPaciente(clinicaId, pacienteId)) === null) throw new NotFoundException('Paciente nao encontrado.');
  }

  private async assertPacienteOstomizado(clinicaId: string, pacienteId: string): Promise<void> {
    const classificacoes = await this.pacientesService.classificacoesDoPaciente(clinicaId, pacienteId);
    if (classificacoes === null) throw new NotFoundException('Paciente nao encontrado.');
    if (!classificacoes.includes(ClassificacaoArea.OT)) {
      throw new BadRequestException('Demarcacao so pode ser registrada para paciente com classificacao OT (ostomias).');
    }
  }

  private assertEnfermeiro(user: AuthTokenPayload): void {
    if (user.papel !== Papel.ENFERMEIRO) throw new ForbiddenException('Somente enfermeiros acessam a demarcacao pre-operatoria.');
  }

  private assertAutor(d: Demarcacao, user: AuthTokenPayload): void {
    if (d.realizadaPor !== user.sub) throw new ForbiddenException('Somente o enfermeiro autor altera, assina ou faz adendo nesta demarcacao.');
  }

  /** HMAC-SHA256 com PRONTUARIO_SIGNATURE_SECRET sobre o conteúdo, o autor, o COREN e a data (mesmo padrão da consulta). */
  hashAssinatura(d: Demarcacao, coren: string, dataAssinatura: Date): string {
    const secret = this.configService.getConfig().prontuarioSignatureSecret;
    const payload = {
      demarcacao: {
        clinicaId: d.clinicaId,
        pacienteId: d.pacienteId,
        realizadaPor: d.realizadaPor,
        conteudo: d.conteudo,
        // R2a: só entra quando há foto confirmada (demarcações sem foto mantêm o mesmo selo de antes).
        ...(d.manifestoAnexos ? { manifestoAnexos: d.manifestoAnexos } : {}),
      },
      coren,
      dataAssinatura: dataAssinatura.toISOString(),
    };
    return createHmac('sha256', secret).update(stableStringify(payload)).digest('hex');
  }

  private async audit(event: AuditEvent, context: DemarcacaoRequestContext, metadata: Record<string, unknown>): Promise<void> {
    await this.auditLogs.create({ event, userId: context.user.sub, email: context.user.email, ip: context.ip, userAgent: context.userAgent, metadata });
  }
}
