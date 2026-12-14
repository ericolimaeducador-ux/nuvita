import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

/**
 * DIREITO 9 — mapa dos caminhos pelos quais dado de paciente SAI do sistema (mapeamento da etapa 5d).
 * Este teste TRAVA o mapa: qualquer arquivo novo (ou existente) que passe a fazer chamada de rede de saída, enviar e-mail,
 * usar um SDK de terceiros ou abrir cliente de storage precisa ser classificado aqui — e, se o destino for quem fabrica,
 * vende ou distribui produtos para estomia (inclusive empresas do mesmo grupo), ANTES de enviar tem de chamar
 * `ConsentimentoComercialService.assertPodeCompartilharComercial(clinicaId, pacienteId)`.
 * Detalhes e linhas: docs/etapas/ETAPA-5D-OSTOMIAS.md.
 */
const SRC = join(__dirname, '..', '..');

/** Padrões de saída de rede / terceiros. */
const PADROES = [/\bfetch\(/, /https?\.request\(/, /nodemailer/, /createTransport/, /from 'axios'/, /@google\/generative-ai/, /new S3Client/, /\.sendMail\(/];

interface Saida {
  /** Para onde vai. */
  destino: string;
  /** Alcança fabricante, distribuidor ou fornecedor de produtos para estomia? */
  setorComercialEstomia: false;
}

const SAIDAS: Record<string, Saida> = {
  // Notificações transacionais ao PRÓPRIO paciente (ou responsável legal), por provedor técnico de entrega.
  'modules/notificacoes/infrastructure/senders/email.sender.ts': { destino: 'e-mail do paciente/responsável, via provedor de e-mail (operador técnico)', setorComercialEstomia: false },
  'modules/notificacoes/infrastructure/senders/sms.sender.ts': { destino: 'SMS ao paciente/responsável (Twilio, operador técnico)', setorComercialEstomia: false },
  'modules/notificacoes/infrastructure/senders/whatsapp.sender.ts': { destino: 'WhatsApp ao paciente/responsável (Evolution/Z-API, operador técnico)', setorComercialEstomia: false },
  // IA clínica antiga: DESLIGADA no servidor (R1: 403 "Recurso desativado.") e o provedor é de IA, não do setor de estomia.
  'modules/ia-clinica/infrastructure/anthropic.client.ts': { destino: 'provedor de IA (desativado na R1); nunca fabricante/distribuidor', setorComercialEstomia: false },
  // Armazenamento próprio (R2) de documentos e anexos da própria clínica, por URL assinada de curta duração.
  'modules/documentos/infrastructure/storage/s3-document-storage.service.ts': { destino: 'storage privado da clínica (Cloudflare R2)', setorComercialEstomia: false },
};

function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap((nome) => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return arquivos(caminho);
    return caminho.endsWith('.ts') && !caminho.endsWith('.spec.ts') ? [caminho] : [];
  });
}

describe('Direito 9 — mapa de caminhos de saída de dado de paciente', () => {
  const achados = arquivos(SRC)
    .filter((f) => PADROES.some((p) => p.test(readFileSync(f, 'utf8'))))
    .map((f) => relative(SRC, f).split('\\').join('/'))
    .sort();

  it('todo arquivo com chamada de saída está classificado (novo caminho reprova até ser revisado)', () => {
    const novos = achados.filter((f) => !(f in SAIDAS));
    expect({ novosCaminhosSemClassificacao: novos }).toEqual({ novosCaminhosSemClassificacao: [] });
  });

  it('o mapa não lista arquivo que não existe mais', () => {
    expect(Object.keys(SAIDAS).filter((f) => !achados.includes(f))).toEqual([]);
  });

  it('nenhum caminho atual está classificado como destino do setor comercial de estomia', () => {
    expect(Object.values(SAIDAS).filter((s) => s.setorComercialEstomia)).toEqual([]);
  });

  it('nenhum módulo interno (entregas, produtos, analytics…) faz chamada de rede: catálogo, entregas e analytics são internos', () => {
    const rede = achados.filter((f) => /^modules\/(entregas|produtos|checklist-documentos|followup|captacao|analytics)\//.test(f));
    expect(rede).toEqual([]);
  });
});
