import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import { ConsentimentoPacienteRepository, NovoConsentimentoPaciente } from '../../application/ports/consentimento-paciente.repository';
import { AnexoTermoConsentimento, ConsentimentoPaciente, FinalidadeConsentimento } from '../../domain/consentimento-paciente.entity';
import {
  AnexoTermoConsentimentoDocument,
  AnexoTermoConsentimentoMongo,
  ConsentimentoPacienteDocument,
  ConsentimentoPacienteMongo,
} from './consentimento-paciente.schema';

const ABERTO = { revogadoEm: null, substituidoEm: null };

@Injectable()
export class ConsentimentoPacienteMongoRepository implements ConsentimentoPacienteRepository {
  private readonly logger = new Logger(ConsentimentoPacienteMongoRepository.name);

  constructor(
    @InjectModel(ConsentimentoPacienteMongo.name) private readonly consentimentos: Model<ConsentimentoPacienteDocument>,
    @InjectModel(AnexoTermoConsentimentoMongo.name) private readonly anexos: Model<AnexoTermoConsentimentoDocument>,
  ) {}

  async criar(data: NovoConsentimentoPaciente, substituir?: { id: string; por: string; em: Date }): Promise<ConsentimentoPaciente> {
    // Sem transação: encerra o antigo (condicional) e insere o novo; se a inserção falhar, reabre o antigo.
    if (substituir) {
      const r = await this.consentimentos.updateOne(
        { _id: substituir.id, clinicaId: data.clinicaId, ...ABERTO },
        { $set: { substituidoEm: substituir.em, substituidoPor: substituir.por } },
      );
      if (r.modifiedCount !== 1) throw Object.assign(new Error('Consentimento a substituir ja encerrado.'), { code: 11000 });
    }
    try {
      const doc = await this.consentimentos.create({ ...data, revogadoEm: null, revogadoPor: null, substituidoEm: null, substituidoPor: null });
      return this.comId<ConsentimentoPaciente>(doc.toObject() as unknown as Record<string, unknown>);
    } catch (erro) {
      if (substituir) {
        await this.consentimentos
          .updateOne({ _id: substituir.id, substituidoEm: substituir.em }, { $set: { substituidoEm: null, substituidoPor: null } })
          .catch((e: Error) => this.logger.error(`Nao reabriu o consentimento ${substituir.id}: ${e.message}`));
      }
      throw erro;
    }
  }

  async aberto(clinicaId: string, pacienteId: string, finalidade: FinalidadeConsentimento): Promise<ConsentimentoPaciente | null> {
    const doc = await this.consentimentos.findOne({ clinicaId, pacienteId, finalidade, ...ABERTO }).sort({ criadoEm: -1 }).lean();
    return doc ? this.comId<ConsentimentoPaciente>(doc) : null;
  }

  async listar(clinicaId: string, pacienteId: string): Promise<ConsentimentoPaciente[]> {
    const docs = await this.consentimentos.find({ clinicaId, pacienteId }).sort({ criadoEm: -1, _id: -1 }).lean();
    return docs.map((d) => this.comId<ConsentimentoPaciente>(d));
  }

  async findById(clinicaId: string, id: string): Promise<ConsentimentoPaciente | null> {
    if (!isValidObjectId(id)) return null;
    const doc = await this.consentimentos.findOne({ _id: id, clinicaId }).lean();
    return doc ? this.comId<ConsentimentoPaciente>(doc) : null;
  }

  async revogar(clinicaId: string, id: string, por: string, em: Date): Promise<ConsentimentoPaciente | null> {
    if (!isValidObjectId(id)) return null;
    const doc = await this.consentimentos
      .findOneAndUpdate({ _id: id, clinicaId, ...ABERTO }, { $set: { revogadoEm: em, revogadoPor: por } }, { new: true })
      .lean();
    return doc ? this.comId<ConsentimentoPaciente>(doc) : null;
  }

  async criarAnexo(data: Omit<AnexoTermoConsentimento, 'id' | 'criadoEm' | 'confirmadoEm' | 'hashVerificado'>): Promise<AnexoTermoConsentimento> {
    const doc = await this.anexos.create({ ...data, confirmadoEm: null });
    return this.comId<AnexoTermoConsentimento>(doc.toObject() as unknown as Record<string, unknown>);
  }

  async findAnexo(clinicaId: string, id: string): Promise<AnexoTermoConsentimento | null> {
    if (!isValidObjectId(id)) return null;
    const doc = await this.anexos.findOne({ _id: id, clinicaId }).lean();
    return doc ? this.comId<AnexoTermoConsentimento>(doc) : null;
  }

  async confirmarAnexo(clinicaId: string, id: string, dados: { confirmadoEm: Date; url: string }): Promise<AnexoTermoConsentimento | null> {
    if (!isValidObjectId(id)) return null;
    const doc = await this.anexos
      .findOneAndUpdate(
        { _id: id, clinicaId, confirmadoEm: null },
        { $set: { confirmadoEm: dados.confirmadoEm, url: dados.url, hashVerificado: true } },
        { new: true },
      )
      .lean();
    return doc ? this.comId<AnexoTermoConsentimento>(doc) : null;
  }

  private comId<T>(doc: Record<string, unknown>): T {
    const { _id, ...rest } = doc as Record<string, unknown> & { _id: { toString(): string } };
    return { id: _id.toString(), ...rest } as T;
  }
}
