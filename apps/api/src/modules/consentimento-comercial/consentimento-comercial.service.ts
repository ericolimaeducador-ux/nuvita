import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import { IsISO8601, IsMongoId, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  AVISOS_DIREITO9,
  FINALIDADE_COMPARTILHAMENTO_COMERCIAL,
} from '../../../../../packages/shared/src/consulta';
import { AuthTokenPayload, Papel } from '../../../../../packages/shared/src/auth';
import { ClassificacaoArea } from '../../../../../packages/shared/src/paciente';
import { resolveTenantClinicaId } from '../../common/tenancy/resolve-clinica-id';
import { AUDIT_LOG_REPOSITORY } from '../auth/auth.constants';
import { AuditLogRepository } from '../auth/application/ports/audit-log.repository';
import { AuditEvent } from '../auth/domain/audit-event.enum';
import { PacientesService } from '../pacientes/application/pacientes.service';
import { ConsentimentoComercialDocument, ConsentimentoComercialMongo } from './consentimento-comercial.schema';

export class RegistrarConsentimentoComercialDto {
  @IsOptional() @IsString() clinicaId?: string;
  @IsMongoId() pacienteId!: string;
  /** Quando o consentimento foi obtido (não pode ser no futuro). */
  @IsISO8601({ strict: true }) obtidoEm!: string;
  /** A quem o paciente autorizou o compartilhamento (texto). */
  @IsString() @IsNotEmpty() @MaxLength(300) destinatario!: string;
}

export class PacienteConsentimentoQueryDto {
  @IsOptional() @IsString() clinicaId?: string;
  @IsMongoId() pacienteId!: string;
}

export interface ConsentimentoComercial {
  id: string;
  clinicaId: string;
  pacienteId: string;
  finalidade: typeof FINALIDADE_COMPARTILHAMENTO_COMERCIAL;
  obtidoEm: Date;
  registradoPor: string;
  destinatario: string;
  revogadoEm: Date | null;
  revogadoPor: string | null;
  criadoEm: Date;
}

export interface ConsentimentoComercialContext {
  ip: string;
  userAgent: string;
  user: AuthTokenPayload;
}

/** Quem pede a guarda pode informar o contexto para a recusa ser auditada (sem dado clínico). */
export interface OpcoesGuardaComercial {
  /** Para quem os dados iriam; se informado, tem de coincidir com o destinatário autorizado pelo paciente. */
  destinatario?: string;
  /** Rótulo do caminho de saída (ex.: "exportacao-csv"), só para auditoria. */
  caminho?: string;
  contexto?: ConsentimentoComercialContext;
}

/**
 * DIREITO 9 (Carta de Direitos da Pessoa Ostomizada, IOA). GUARDA ÚNICA `assertPodeCompartilharComercial`: TODO caminho —
 * atual ou futuro — que envie dado IDENTIFICÁVEL de paciente para fora do sistema em direção a quem fabrica, vende ou
 * distribui produtos para estomia (inclusive empresas do mesmo grupo) tem de chamá-la ANTES de enviar. Falha FECHADA:
 * paciente inexistente na clínica, erro de leitura ou consentimento ausente/revogado -> recusa.
 * Hoje (mapeamento da etapa 5d) NENHUM caminho envia dado de paciente a fabricante/distribuidor/fornecedor.
 * TODO(legal): base LGPD e texto do termo.
 */
@Injectable()
export class ConsentimentoComercialService {
  constructor(
    @InjectModel(ConsentimentoComercialMongo.name) private readonly model: Model<ConsentimentoComercialDocument>,
    @Inject(AUDIT_LOG_REPOSITORY) private readonly auditLogs: AuditLogRepository,
    private readonly pacientesService: PacientesService,
  ) {}

  // ---------------- guarda ----------------

  async assertPodeCompartilharComercial(clinicaId: string, pacienteId: string, opcoes: OpcoesGuardaComercial = {}): Promise<void> {
    const motivo = await this.motivoDaRecusa(clinicaId, pacienteId, opcoes.destinatario);
    if (!motivo) return;
    if (opcoes.contexto) {
      const { contexto } = opcoes;
      await this.auditLogs
        .create({
          event: AuditEvent.COMPARTILHAMENTO_COMERCIAL_RECUSADO,
          userId: contexto.user.sub,
          email: contexto.user.email,
          ip: contexto.ip,
          userAgent: contexto.userAgent,
          metadata: { clinicaId, pacienteId, motivo, ...(opcoes.caminho ? { caminho: opcoes.caminho } : {}) },
        })
        .catch(() => undefined);
    }
    throw new ForbiddenException(AVISOS_DIREITO9.semConsentimento);
  }

  /** Versão booleana (nunca lança): útil para filtrar listas antes de enviar. */
  async podeCompartilharComercial(clinicaId: string, pacienteId: string, destinatario?: string): Promise<boolean> {
    return (await this.motivoDaRecusa(clinicaId, pacienteId, destinatario)) === null;
  }

  private async motivoDaRecusa(clinicaId: string, pacienteId: string, destinatario?: string): Promise<string | null> {
    let classificacoes: ClassificacaoArea[] | null;
    try {
      classificacoes = await this.pacientesService.classificacoesDoPaciente(clinicaId, pacienteId);
    } catch {
      return 'ERRO_DE_LEITURA';
    }
    if (classificacoes === null) return 'PACIENTE_NAO_ENCONTRADO';
    // A regra é do paciente ostomizado; os demais não passam por ela.
    if (!classificacoes.includes(ClassificacaoArea.OT)) return null;
    let vigente: ConsentimentoComercial | null;
    try {
      vigente = await this.vigente(clinicaId, pacienteId);
    } catch {
      return 'ERRO_DE_LEITURA';
    }
    if (!vigente) return 'SEM_CONSENTIMENTO_VIGENTE';
    if (destinatario !== undefined && normalizar(destinatario) !== normalizar(vigente.destinatario)) return 'DESTINATARIO_NAO_AUTORIZADO';
    return null;
  }

  // ---------------- consentimento ----------------

  async listar(query: PacienteConsentimentoQueryDto, context: ConsentimentoComercialContext): Promise<{ vigente: ConsentimentoComercial | null; historico: ConsentimentoComercial[] }> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, query.clinicaId);
    await this.assertPacienteDaClinica(clinicaId, query.pacienteId);
    const docs = await this.model.find({ clinicaId, pacienteId: query.pacienteId }).sort({ criadoEm: -1, _id: -1 }).lean();
    const historico = docs.map((d) => this.comId(d));
    return { vigente: historico.find((c) => c.revogadoEm == null) ?? null, historico };
  }

  async registrar(dto: RegistrarConsentimentoComercialDto, context: ConsentimentoComercialContext): Promise<ConsentimentoComercial> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, dto.clinicaId);
    await this.assertPacienteDaClinica(clinicaId, dto.pacienteId);
    const obtidoEm = new Date(dto.obtidoEm);
    if (Number.isNaN(obtidoEm.getTime()) || obtidoEm.getTime() > Date.now() + 60_000) throw new BadRequestException('obtidoEm invalido (no futuro).');
    if (dto.destinatario.trim() === '') throw new BadRequestException('Informe o destinatario autorizado.');
    if (await this.vigente(clinicaId, dto.pacienteId)) throw new ConflictException('Ja existe consentimento vigente para este paciente. Revogue antes de registrar outro.');
    try {
      const doc = await this.model.create({
        clinicaId,
        pacienteId: dto.pacienteId,
        finalidade: FINALIDADE_COMPARTILHAMENTO_COMERCIAL,
        obtidoEm,
        registradoPor: context.user.sub,
        destinatario: dto.destinatario.trim(),
        revogadoEm: null,
        revogadoPor: null,
      });
      const c = this.comId(doc.toObject() as unknown as Record<string, unknown>);
      await this.audit(AuditEvent.CONSENTIMENTO_COMERCIAL_REGISTRADO, context, { clinicaId, pacienteId: dto.pacienteId, consentimentoId: c.id });
      return c;
    } catch (erro) {
      if ((erro as { code?: number }).code === 11000) throw new ConflictException('Ja existe consentimento vigente para este paciente. Revogue antes de registrar outro.');
      throw erro;
    }
  }

  /** Revogar não apaga nada: o histórico fica; a guarda passa a recusar. */
  async revogar(id: string, clinicaIdQuery: string | undefined, context: ConsentimentoComercialContext): Promise<ConsentimentoComercial> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, clinicaIdQuery);
    const doc = isValidObjectId(id)
      ? await this.model.findOneAndUpdate({ _id: id, clinicaId, revogadoEm: null }, { $set: { revogadoEm: new Date(), revogadoPor: context.user.sub } }, { new: true }).lean()
      : null;
    if (!doc) throw new NotFoundException('Consentimento vigente nao encontrado.');
    await this.audit(AuditEvent.CONSENTIMENTO_COMERCIAL_REVOGADO, context, { clinicaId, pacienteId: doc.pacienteId, consentimentoId: id });
    return this.comId(doc);
  }

  // ---------------- internos ----------------

  private async vigente(clinicaId: string, pacienteId: string): Promise<ConsentimentoComercial | null> {
    const doc = await this.model.findOne({ clinicaId, pacienteId, revogadoEm: null }).sort({ criadoEm: -1 }).lean();
    return doc ? this.comId(doc) : null;
  }

  private async assertPacienteDaClinica(clinicaId: string, pacienteId: string): Promise<void> {
    if ((await this.pacientesService.classificacoesDoPaciente(clinicaId, pacienteId)) === null) throw new NotFoundException('Paciente nao encontrado.');
  }

  private assertEnfermeiro(user: AuthTokenPayload): void {
    if (user.papel !== Papel.ENFERMEIRO) throw new ForbiddenException('Somente enfermeiros registram o consentimento de compartilhamento.');
  }

  private comId(doc: Record<string, unknown>): ConsentimentoComercial {
    const { _id, ...rest } = doc as Record<string, unknown> & { _id: { toString(): string } };
    return { id: _id.toString(), ...rest } as unknown as ConsentimentoComercial;
  }

  private async audit(event: AuditEvent, context: ConsentimentoComercialContext, metadata: Record<string, unknown>): Promise<void> {
    await this.auditLogs.create({ event, userId: context.user.sub, email: context.user.email, ip: context.ip, userAgent: context.userAgent, metadata });
  }
}

function normalizar(s: string): string {
  return s.trim().toLocaleLowerCase('pt-BR');
}
