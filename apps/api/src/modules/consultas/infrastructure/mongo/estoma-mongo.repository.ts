import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import { EstomaRepository, MudancaStatusEstoma, NovoEstoma } from '../../application/ports/estoma.repository';
import { CorrecaoEstoma, Estoma, IdentificacaoEstoma } from '../../domain/estoma.entity';
import { EstomaDocument, EstomaMongo } from './estoma.schema';

@Injectable()
export class EstomaMongoRepository implements EstomaRepository {
  constructor(@InjectModel(EstomaMongo.name) private readonly estomas: Model<EstomaDocument>) {}

  async create(data: NovoEstoma): Promise<Estoma> {
    const doc = await this.estomas.create({ ...data, status: 'ATIVO', correcoes: [], versao: 1 });
    return this.comId(doc.toObject() as unknown as Record<string, unknown>);
  }

  async ultimoNumero(clinicaId: string, pacienteId: string): Promise<number> {
    const ultimo = await this.estomas.findOne({ clinicaId, pacienteId }).sort({ numero: -1 }).lean();
    return ultimo?.numero ?? 0;
  }

  async findById(clinicaId: string, id: string): Promise<Estoma | null> {
    if (!isValidObjectId(id)) return null;
    const doc = await this.estomas.findOne({ _id: id, clinicaId }).lean();
    return doc ? this.comId(doc) : null;
  }

  async listByPaciente(clinicaId: string, pacienteId: string): Promise<Estoma[]> {
    const docs = await this.estomas.find({ clinicaId, pacienteId }).sort({ numero: 1 }).lean();
    return docs.map((d) => this.comId(d));
  }

  async corrigir(clinicaId: string, id: string, versaoEsperada: number, identificacao: IdentificacaoEstoma, correcao: CorrecaoEstoma): Promise<Estoma | null> {
    if (!isValidObjectId(id)) return null;
    // Campos opcionais ausentes na correção são REMOVIDOS do estoma ($unset), não herdados da versão anterior.
    const unset: Record<string, 1> = {};
    for (const campo of ['tipoOutra', 'construcaoOutra', 'dataCirurgia'] as const) {
      if (identificacao[campo] === undefined) unset[campo] = 1;
    }
    const doc = await this.estomas
      .findOneAndUpdate(
        { _id: id, clinicaId, versao: versaoEsperada },
        {
          $set: { ...Object.fromEntries(Object.entries(identificacao).filter(([, v]) => v !== undefined)), atualizadoEm: new Date() },
          ...(Object.keys(unset).length > 0 ? { $unset: unset } : {}),
          $push: { correcoes: correcao },
          $inc: { versao: 1 },
        },
        { new: true },
      )
      .lean();
    return doc ? this.comId(doc) : null;
  }

  async alterarStatus(clinicaId: string, id: string, m: MudancaStatusEstoma): Promise<Estoma | null> {
    if (!isValidObjectId(id)) return null;
    const doc = await this.estomas
      .findOneAndUpdate(
        { _id: id, clinicaId, status: 'ATIVO' },
        {
          $set: {
            status: m.status,
            ...(m.motivoEncerramento ? { motivoEncerramento: m.motivoEncerramento } : {}),
            statusConsultaId: m.consultaId,
            statusAlteradoEm: m.em,
            statusAlteradoPor: m.por,
            atualizadoEm: new Date(),
          },
        },
        { new: true },
      )
      .lean();
    return doc ? this.comId(doc) : null;
  }

  private comId(doc: Record<string, unknown>): Estoma {
    const { _id, ...rest } = doc as Record<string, unknown> & { _id: { toString(): string } };
    return { id: _id.toString(), ...rest } as unknown as Estoma;
  }
}
