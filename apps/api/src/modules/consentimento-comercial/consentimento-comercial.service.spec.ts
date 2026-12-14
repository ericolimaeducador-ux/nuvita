import 'reflect-metadata';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AuthTokenPayload, Papel } from '../../../../../packages/shared/src/auth';
import { AVISOS_DIREITO9 } from '../../../../../packages/shared/src/consulta';
import { AuditLogRepository } from '../auth/application/ports/audit-log.repository';
import { AuditEvent } from '../auth/domain/audit-event.enum';
import { PacientesService } from '../pacientes/application/pacientes.service';
import { ConsentimentoComercialController } from './consentimento-comercial.controller';
import {
  ConsentimentoComercial,
  ConsentimentoComercialContext,
  ConsentimentoComercialService,
  RegistrarConsentimentoComercialDto,
} from './consentimento-comercial.service';

const CLINICA = 'clinica-1';
const OT = '65f000000000000000000001';
const SEM_OT = '65f000000000000000000002';
const INEXISTENTE = '65f0000000000000000000ff';
const usuario = (papel: Papel, sub = 'enf-1', clinicaId = CLINICA): AuthTokenPayload => ({ sub, email: `${sub}@nuvita.test`, papel, clinicaId, jti: 'j', typ: 'access' as const });
const ctx = (u: AuthTokenPayload): ConsentimentoComercialContext => ({ ip: '127.0.0.1', userAgent: 'jest', user: u });
const ENF = ctx(usuario(Papel.ENFERMEIRO));
const COLEGA = ctx(usuario(Papel.ENFERMEIRO, 'enf-2'));

/** Model do Mongoose em memória (só o que o serviço usa), com o índice único parcial de "vigente por paciente". */
function modelEmMemoria() {
  const docs: Array<Record<string, unknown>> = [];
  const casa = (d: Record<string, unknown>, filtro: Record<string, unknown>) =>
    Object.entries(filtro).every(([k, v]) => (v === null ? d[k] == null : d[k] === v));
  const consulta = (filtro: Record<string, unknown>) => {
    let r = docs.filter((d) => casa(d, filtro));
    const q = {
      sort: () => { r = [...r].reverse(); return q; },
      lean: () => Promise.resolve(q.um ? r[0] ?? null : r.map((d) => ({ ...d }))),
      um: false,
    };
    return q;
  };
  const model = {
    falharLeitura: false,
    find: (f: Record<string, unknown>) => consulta(f),
    findOne: (f: Record<string, unknown>) => {
      if (model.falharLeitura) throw new Error('mongo indisponivel');
      const q = consulta(f);
      q.um = true;
      return q;
    },
    create: async (data: Record<string, unknown>) => {
      if (docs.some((d) => d.clinicaId === data.clinicaId && d.pacienteId === data.pacienteId && d.revogadoEm == null)) throw Object.assign(new Error('dup'), { code: 11000 });
      const doc = { ...data, _id: { toString: () => `65f0000000000000000c${String(docs.length + 1).padStart(4, '0')}` }, criadoEm: new Date() };
      docs.push(doc);
      return { toObject: () => ({ ...doc }) };
    },
    findOneAndUpdate: (f: Record<string, unknown>, upd: { $set: Record<string, unknown> }) => ({
      lean: async () => {
        const d = docs.find((x) => (x._id as { toString(): string }).toString() === f._id && x.clinicaId === f.clinicaId && x.revogadoEm == null);
        if (!d) return null;
        Object.assign(d, upd.$set);
        return { ...d };
      },
    }),
  };
  return { model, docs };
}

function montar(classificacoesPorId: Record<string, string[]> = { [OT]: ['OT'], [SEM_OT]: ['IU'] }) {
  const { model, docs } = modelEmMemoria();
  const auditCreate = jest.fn().mockResolvedValue(undefined);
  const pacientes = {
    classificacoesDoPaciente: jest.fn().mockImplementation((clinicaId: string, id: string) =>
      Promise.resolve(clinicaId === CLINICA && classificacoesPorId[id] ? classificacoesPorId[id] : null)),
  };
  const service = new ConsentimentoComercialService(model as never, { create: auditCreate } as unknown as AuditLogRepository, pacientes as unknown as PacientesService);
  const eventos = () => auditCreate.mock.calls.map((x) => x[0].event);
  return { service, model, docs, auditCreate, eventos, pacientes };
}

const registrar = (s: ConsentimentoComercialService, pacienteId = OT, destinatario = 'Distribuidora Exemplo Ltda', quem = ENF) =>
  s.registrar({ pacienteId, obtidoEm: '2026-12-01T10:00:00.000Z', destinatario } as RegistrarConsentimentoComercialDto, quem);

describe('Direito 9 — guarda única assertPodeCompartilharComercial', () => {
  it('paciente OT SEM consentimento: a guarda recusa (padrão = ausente) e audita com o caminho, sem dado clínico', async () => {
    const x = montar();
    await expect(x.service.assertPodeCompartilharComercial(CLINICA, OT, { contexto: ENF, caminho: 'exportacao-teste' })).rejects.toThrow(AVISOS_DIREITO9.semConsentimento);
    await expect(x.service.assertPodeCompartilharComercial(CLINICA, OT)).rejects.toBeInstanceOf(ForbiddenException);
    const ev = x.auditCreate.mock.calls.find((c) => c[0].event === AuditEvent.COMPARTILHAMENTO_COMERCIAL_RECUSADO)![0];
    expect(ev.metadata).toEqual({ clinicaId: CLINICA, pacienteId: OT, motivo: 'SEM_CONSENTIMENTO_VIGENTE', caminho: 'exportacao-teste' });
    expect(await x.service.podeCompartilharComercial(CLINICA, OT)).toBe(false);
  });

  it('consentimento vigente: a guarda permite', async () => {
    const x = montar();
    await registrar(x.service);
    await expect(x.service.assertPodeCompartilharComercial(CLINICA, OT)).resolves.toBeUndefined();
    expect(await x.service.podeCompartilharComercial(CLINICA, OT)).toBe(true);
  });

  it('consentimento REVOGADO: a guarda volta a recusar (e o histórico fica)', async () => {
    const x = montar();
    const c = await registrar(x.service);
    await x.service.revogar(c.id, undefined, COLEGA);
    await expect(x.service.assertPodeCompartilharComercial(CLINICA, OT)).rejects.toBeInstanceOf(ForbiddenException);
    expect(x.docs).toHaveLength(1);
    expect(x.docs[0]).toMatchObject({ revogadoPor: 'enf-2' });
    expect(x.docs[0].revogadoEm).toBeInstanceOf(Date);
    // Um novo consentimento pode ser registrado depois de revogar.
    await expect(registrar(x.service)).resolves.toBeDefined();
    await expect(x.service.assertPodeCompartilharComercial(CLINICA, OT)).resolves.toBeUndefined();
  });

  it('paciente SEM classificação OT não é alcançado pela regra (passa sem consentimento)', async () => {
    const x = montar();
    await expect(x.service.assertPodeCompartilharComercial(CLINICA, SEM_OT)).resolves.toBeUndefined();
  });

  it('paciente com OT entre outras classificações também é protegido', async () => {
    const x = montar({ [OT]: ['IU', 'OT'] });
    await expect(x.service.assertPodeCompartilharComercial(CLINICA, OT)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('falha FECHADA: paciente inexistente na clínica, outra clínica ou erro de leitura -> recusa', async () => {
    const x = montar();
    await expect(x.service.assertPodeCompartilharComercial(CLINICA, INEXISTENTE)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(x.service.assertPodeCompartilharComercial('clinica-2', OT)).rejects.toBeInstanceOf(ForbiddenException);
    x.pacientes.classificacoesDoPaciente.mockRejectedValueOnce(new Error('mongo caiu'));
    await expect(x.service.assertPodeCompartilharComercial(CLINICA, OT)).rejects.toBeInstanceOf(ForbiddenException);
    await registrar(x.service);
    x.model.falharLeitura = true;
    await expect(x.service.assertPodeCompartilharComercial(CLINICA, OT)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('destinatário informado precisa ser o autorizado pelo paciente (sem diferenciar caixa/espaços)', async () => {
    const x = montar();
    await registrar(x.service, OT, 'Distribuidora Exemplo Ltda');
    await expect(x.service.assertPodeCompartilharComercial(CLINICA, OT, { destinatario: '  distribuidora exemplo ltda ' })).resolves.toBeUndefined();
    await expect(x.service.assertPodeCompartilharComercial(CLINICA, OT, { destinatario: 'Outra Empresa do Mesmo Grupo' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('falha ao auditar a recusa não derruba a recusa', async () => {
    const x = montar();
    x.auditCreate.mockRejectedValue(new Error('audit fora'));
    await expect(x.service.assertPodeCompartilharComercial(CLINICA, OT, { contexto: ENF })).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('Direito 9 — consentimento por paciente', () => {
  it('registra com finalidade fixa, obtidoEm, registradoPor, destinatário; auditado só com ids', async () => {
    const x = montar();
    const c = await registrar(x.service, OT, '  Empresa X  ');
    expect(c).toMatchObject({
      clinicaId: CLINICA,
      pacienteId: OT,
      finalidade: 'COMPARTILHAMENTO_COMERCIAL_ESTOMIA',
      registradoPor: 'enf-1',
      destinatario: 'Empresa X',
      revogadoEm: null,
      revogadoPor: null,
    });
    expect(c.obtidoEm).toEqual(new Date('2026-12-01T10:00:00.000Z'));
    const ev = x.auditCreate.mock.calls.find((e) => e[0].event === AuditEvent.CONSENTIMENTO_COMERCIAL_REGISTRADO)![0];
    expect(ev.metadata).toEqual({ clinicaId: CLINICA, pacienteId: OT, consentimentoId: c.id });
    expect(JSON.stringify(ev.metadata)).not.toMatch(/Empresa X/);
  });

  it('ausente por padrão: sem registro, listar devolve vigente null', async () => {
    const x = montar();
    expect(await x.service.listar({ pacienteId: OT }, ENF)).toEqual({ vigente: null, historico: [] });
  });

  it('segundo consentimento vigente -> 409; data no futuro -> 400; destinatário vazio -> 400', async () => {
    const x = montar();
    await registrar(x.service);
    await expect(registrar(x.service)).rejects.toBeInstanceOf(ConflictException);
    const y = montar();
    await expect(y.service.registrar({ pacienteId: OT, obtidoEm: '2999-01-01T00:00:00.000Z', destinatario: 'x' } as RegistrarConsentimentoComercialDto, ENF)).rejects.toBeInstanceOf(BadRequestException);
    await expect(y.service.registrar({ pacienteId: OT, obtidoEm: '2026-12-01T10:00:00.000Z', destinatario: '   ' } as RegistrarConsentimentoComercialDto, ENF)).rejects.toBeInstanceOf(BadRequestException);
    const erros = (await validate(plainToInstance(RegistrarConsentimentoComercialDto, { pacienteId: OT, obtidoEm: '2026-12-01T10:00:00.000Z' }))).map((e) => e.property);
    expect(erros).toContain('destinatario');
  });

  it('revogar: audita; revogar de novo (já revogado) ou id inexistente -> 404', async () => {
    const x = montar();
    const c = await registrar(x.service);
    await x.service.revogar(c.id, undefined, ENF);
    expect(x.eventos()).toContain(AuditEvent.CONSENTIMENTO_COMERCIAL_REVOGADO);
    await expect(x.service.revogar(c.id, undefined, ENF)).rejects.toBeInstanceOf(NotFoundException);
    await expect(x.service.revogar('nao-e-id', undefined, ENF)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('SECRETARIA, ADMIN e SUPER_ADMIN não registram, leem nem revogam (403); outra clínica -> 404', async () => {
    const x = montar();
    const c = await registrar(x.service);
    for (const papel of [Papel.SECRETARIA, Papel.ADMIN, Papel.SUPER_ADMIN]) {
      const quem = ctx(usuario(papel, 'outro'));
      await expect(registrar(x.service, OT, 'x', quem)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(x.service.listar({ pacienteId: OT }, quem)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(x.service.revogar(c.id, undefined, quem)).rejects.toBeInstanceOf(ForbiddenException);
    }
    await expect(registrar(x.service, OT, 'x', ctx(usuario(Papel.ENFERMEIRO, 'enf-x', 'clinica-2')))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('nunca apaga: nenhum método/rota de exclusão', () => {
    for (const proto of [ConsentimentoComercialService.prototype, ConsentimentoComercialController.prototype]) {
      expect(Object.getOwnPropertyNames(proto).join(',')).not.toMatch(/excluir|delete|remover|remove/i);
    }
  });

  it('o texto do termo e a base LGPD ficam como TODO(legal), sem texto provisório inventado', () => {
    expect(AVISOS_DIREITO9.termoPendente).toMatch(/TODO\(legal\)/);
    const tipo: ConsentimentoComercial['finalidade'] = 'COMPARTILHAMENTO_COMERCIAL_ESTOMIA';
    expect(tipo).toBe('COMPARTILHAMENTO_COMERCIAL_ESTOMIA');
  });
});
