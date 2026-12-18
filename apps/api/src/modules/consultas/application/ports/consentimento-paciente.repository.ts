import { AnexoTermoConsentimento, ConsentimentoPaciente, FinalidadeConsentimento } from '../../domain/consentimento-paciente.entity';

export type NovoConsentimentoPaciente = Omit<ConsentimentoPaciente, 'id' | 'criadoEm' | 'revogadoEm' | 'revogadoPor' | 'substituidoEm' | 'substituidoPor'>;

export interface ConsentimentoPacienteRepository {
  /** Insere o novo; se `substituirId` vier, encerra aquele como SUBSTITUÍDO antes (só se ainda aberto). */
  criar(data: NovoConsentimentoPaciente, substituir?: { id: string; por: string; em: Date }): Promise<ConsentimentoPaciente>;
  /** O consentimento ABERTO (não revogado nem substituído) da finalidade, se houver. */
  aberto(clinicaId: string, pacienteId: string, finalidade: FinalidadeConsentimento): Promise<ConsentimentoPaciente | null>;
  listar(clinicaId: string, pacienteId: string): Promise<ConsentimentoPaciente[]>;
  findById(clinicaId: string, id: string): Promise<ConsentimentoPaciente | null>;
  /** Revoga só se ainda aberto; devolve null se não havia o que revogar. */
  revogar(clinicaId: string, id: string, por: string, em: Date): Promise<ConsentimentoPaciente | null>;

  criarAnexo(data: Omit<AnexoTermoConsentimento, 'id' | 'criadoEm' | 'confirmadoEm' | 'hashVerificado'>): Promise<AnexoTermoConsentimento>;
  findAnexo(clinicaId: string, id: string): Promise<AnexoTermoConsentimento | null>;
  /** Grava confirmação + URL da cópia verificada, só se ainda não confirmado. */
  confirmarAnexo(clinicaId: string, id: string, dados: { confirmadoEm: Date; url: string }): Promise<AnexoTermoConsentimento | null>;
}
