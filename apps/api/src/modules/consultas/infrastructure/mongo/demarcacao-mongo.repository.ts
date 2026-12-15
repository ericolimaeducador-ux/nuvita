import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import { DemarcacaoRepository, NovaDemarcacao } from '../../application/ports/demarcacao.repository';
import { ItemManifestoAnexo } from '../../domain/consulta-enfermagem.entity';
import {
  AdendoDemarcacao,
  AnexoDemarcacao,
  AssinaturaDemarcacao,
  ConteudoDemarcacao,
  Demarcacao,
  StatusDemarcacao,
} from '../../domain/demarcacao.entity';
import {
  AdendoDemarcacaoDocument,
  AdendoDemarcacaoMongo,
  AnexoDemarcacaoDocument,
  AnexoDemarcacaoMongo,
  DemarcacaoDocument,
  DemarcacaoMongo,
} from './demarcacao.schema';

@Injectable()
export class DemarcacaoMongoRepository implements DemarcacaoRepository {
  constructor(
    @InjectModel(DemarcacaoMongo.name) private readonly model: Model<DemarcacaoDocument>,
    @InjectModel(AdendoDemarcacaoMongo.name) private readonly adendos: Model<AdendoDemarcacaoDocument>,
    @InjectModel(AnexoDemarcacaoMongo.name) private readonly anexos: Model<AnexoDemarcacaoDocument>,
  ) {}

  async create(data: NovaDemarcacao): Promise<Demarcacao> {
    const doc = await this.model.create({ ...data, status: StatusDemarcacao.RASCUNHO, versao: 1 });
    return this.comId<Demarcacao>(doc.toObject() as unknown as Record<string, unknown>);
  }

  async findById(clinicaId: string, id: string): Promise<Demarcacao | null> {
    if (!isValidObjectId(id)) return null;
    const doc = await this.model.findOne({ _id: id, clinicaId }).lean();
    return doc ? this.toEntity(doc) : null;
  }

  async listByPaciente(clinicaId: string, pacienteId: string): Promise<Demarcacao[]> {
    const docs = await this.model.find({ clinicaId, pacienteId }).sort({ criadoEm: 1, _id: 1 }).lean();
    return docs.map((d) => this.toEntity(d));
  }

  async listarComAuditoriaPendente(clinicaId: string, limite: number): Promise<Demarcacao[]> {
    const docs = await this.model
      .find({ clinicaId, status: StatusDemarcacao.ASSINADA, auditoriaAssinaturaPendente: true })
      .sort({ 'assinatura.dataAssinatura': 1, _id: 1 })
      .limit(limite)
      .lean();
    return docs.map((d) => this.toEntity(d));
  }

  async updateRascunho(clinicaId: string, id: string, autorId: string, versaoEsperada: number, conteudo: ConteudoDemarcacao): Promise<Demarcacao | null> {
    if (!isValidObjectId(id)) return null;
    const doc = await this.model
      .findOneAndUpdate(
        { _id: id, clinicaId, realizadaPor: autorId, status: StatusDemarcacao.RASCUNHO, ...filtroVersao(versaoEsperada) },
        { $set: { conteudo, versao: versaoEsperada + 1, atualizadoEm: new Date() } },
        { new: true },
      )
      .lean();
    return doc ? this.toEntity(doc) : null;
  }

  async assinar(
    clinicaId: string,
    id: string,
    autorId: string,
    versaoEsperada: number,
    assinatura: AssinaturaDemarcacao,
    manifestoAnexos?: ItemManifestoAnexo[],
  ): Promise<Demarcacao | null> {
    if (!isValidObjectId(id)) return null;
    const doc = await this.model
      .findOneAndUpdate(
        { _id: id, clinicaId, realizadaPor: autorId, status: StatusDemarcacao.RASCUNHO, ...filtroVersao(versaoEsperada) },
        { $set: { status: StatusDemarcacao.ASSINADA, assinatura, ...(manifestoAnexos ? { manifestoAnexos } : {}), atualizadoEm: new Date() } },
        { new: true },
      )
      .lean();
    return doc ? this.toEntity(doc) : null;
  }

  async marcarAuditoriaAssinatura(clinicaId: string, id: string, pendente: boolean): Promise<void> {
    if (!isValidObjectId(id)) return;
    await this.model.updateOne(
      { _id: id, clinicaId, status: StatusDemarcacao.ASSINADA },
      pendente ? { $set: { auditoriaAssinaturaPendente: true } } : { $unset: { auditoriaAssinaturaPendente: 1 } },
    );
  }

  async listAdendos(clinicaId: string, demarcacaoId: string): Promise<AdendoDemarcacao[]> {
    const docs = await this.adendos.find({ clinicaId, demarcacaoId }).sort({ numero: 1 }).lean();
    return docs.map((d) => this.comId<AdendoDemarcacao>(d));
  }

  async ultimoNumeroAdendo(clinicaId: string, demarcacaoId: string): Promise<number> {
    const ultimo = await this.adendos.findOne({ clinicaId, demarcacaoId }).sort({ numero: -1 }).lean();
    return ultimo?.numero ?? 0;
  }

  async createAdendo(data: Omit<AdendoDemarcacao, 'id' | 'criadoEm'>): Promise<AdendoDemarcacao> {
    const doc = await this.adendos.create(data);
    return this.comId<AdendoDemarcacao>(doc.toObject() as unknown as Record<string, unknown>);
  }

  async createAnexo(data: Omit<AnexoDemarcacao, 'id' | 'criadoEm'>): Promise<AnexoDemarcacao> {
    const doc = await this.anexos.create(data);
    return this.comId<AnexoDemarcacao>(doc.toObject() as unknown as Record<string, unknown>);
  }

  async findAnexo(clinicaId: string, demarcacaoId: string, anexoId: string): Promise<AnexoDemarcacao | null> {
    if (!isValidObjectId(anexoId)) return null;
    const doc = await this.anexos.findOne({ _id: anexoId, clinicaId, demarcacaoId }).lean();
    return doc ? this.comId<AnexoDemarcacao>(doc) : null;
  }

  async listAnexos(clinicaId: string, demarcacaoId: string): Promise<AnexoDemarcacao[]> {
    const docs = await this.anexos.find({ clinicaId, demarcacaoId }).sort({ criadoEm: 1, _id: 1 }).lean();
    return docs.map((d) => this.comId<AnexoDemarcacao>(d));
  }

  async confirmarAnexo(clinicaId: string, demarcacaoId: string, anexoId: string, dados: { confirmadoEm: Date; url: string }): Promise<AnexoDemarcacao | null> {
    if (!isValidObjectId(anexoId)) return null;
    const doc = await this.anexos
      .findOneAndUpdate(
        { _id: anexoId, clinicaId, demarcacaoId, confirmadoEm: null },
        { $set: { confirmadoEm: dados.confirmadoEm, url: dados.url, hashVerificado: true } },
        { new: true },
      )
      .lean();
    return doc ? this.comId<AnexoDemarcacao>(doc) : null;
  }

  private comId<T>(doc: Record<string, unknown>): T {
    const { _id, ...rest } = doc as Record<string, unknown> & { _id: { toString(): string } };
    return { id: _id.toString(), ...rest } as T;
  }

  private toEntity(doc: Record<string, unknown>): Demarcacao {
    const { _id, ...rest } = doc as Record<string, unknown> & { _id: { toString(): string } };
    return { id: _id.toString(), ...rest, versao: typeof rest.versao === 'number' ? rest.versao : 1 } as unknown as Demarcacao;
  }
}

function filtroVersao(versao: number): Record<string, unknown> {
  return versao === 1 ? { $or: [{ versao: 1 }, { versao: { $exists: false } }] } : { versao };
}
