import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import {
  DESCRICAO_FINALIDADE_CONSENTIMENTO,
  MIME_TERMO_CONSENTIMENTO,
  ROTULO_FINALIDADE_CONSENTIMENTO,
  ROTULO_SITUACAO_CONSENTIMENTO,
  SituacaoConsentimento,
  type FinalidadeConsentimento,
  type VersaoTermoConsentimento,
} from '@shared/consulta';
import { ErroConsulta } from '@/components/ErroConsulta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/use-toast';
import { apiErrorMessage } from '@/api/client';
import { consentimentosPacienteApi } from '@/api/resources';
import type { ConsentimentoPaciente } from '@/types';

// R2e — consentimentos do paciente por finalidade (decisões do Erico, 18/12/2026). Só enfermeiro.
// Sem o termo assinado anexado não há registro (LGPD art. 8º § 2º: a prova é da clínica). Versão do termo registrada.
// Revogar não apaga nada: encerra o consentimento; fotos já registradas continuam no prontuário.

const LIMITE_MB = 10;

function BadgeSituacao({ c }: { c: ConsentimentoPaciente | null }) {
  if (!c) return <Badge variant="outline">Sem consentimento</Badge>;
  if (c.situacao === SituacaoConsentimento.VIGENTE) return <Badge variant="secondary">Vigente</Badge>;
  return <Badge variant="destructive">{ROTULO_SITUACAO_CONSENTIMENTO[c.situacao]}</Badge>;
}

function CartaoFinalidade({
  pacienteId,
  finalidade,
  versaoVigente,
  atual,
}: {
  pacienteId: string;
  finalidade: FinalidadeConsentimento;
  versaoVigente: VersaoTermoConsentimento;
  atual: ConsentimentoPaciente | null;
}) {
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const [obtidoEm, setObtidoEm] = useState('');
  const [arquivo, setArquivo] = useState<File | null>(null);
  const invalidar = () => void qc.invalidateQueries({ queryKey: ['consentimentos-paciente', pacienteId] });
  const rotulo = ROTULO_FINALIDADE_CONSENTIMENTO[finalidade];
  const precisaRegistrar = !atual || atual.situacao !== SituacaoConsentimento.VIGENTE;

  const registrar = useMutation({
    mutationFn: async () => {
      const anexoTermoId = await consentimentosPacienteApi.enviarTermo(pacienteId, arquivo!);
      return consentimentosPacienteApi.registrar({
        pacienteId,
        finalidade,
        versaoTermo: versaoVigente.versao,
        obtidoEm: new Date(obtidoEm).toISOString(),
        anexoTermoId,
      });
    },
    onSuccess: () => {
      invalidar();
      setAberto(false);
      setObtidoEm('');
      setArquivo(null);
      toast.success('Consentimento registrado.', rotulo);
    },
    onError: (e) => toast.error('Erro ao registrar o consentimento', apiErrorMessage(e)),
  });
  const revogar = useMutation({
    mutationFn: (id: string) => consentimentosPacienteApi.revogar(id),
    onSuccess: () => {
      invalidar();
      toast.success('Consentimento revogado.', 'O que já foi registrado continua no prontuário.');
    },
    onError: (e) => toast.error('Erro ao revogar o consentimento', apiErrorMessage(e)),
  });
  const verTermo = useMutation({
    mutationFn: (anexoId: string) => consentimentosPacienteApi.urlTermo(anexoId),
    onSuccess: (r) => window.open(r.url, '_blank', 'noopener,noreferrer'),
    onError: (e) => toast.error('Não foi possível abrir o termo', apiErrorMessage(e)),
  });

  const arquivoInvalido =
    arquivo && (!(MIME_TERMO_CONSENTIMENTO as readonly string[]).includes(arquivo.type) || arquivo.size > LIMITE_MB * 1024 * 1024);

  return (
    <div className="space-y-2 rounded-lg border border-border p-3" role="group" aria-label={rotulo}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{rotulo}</span>
        <BadgeSituacao c={atual} />
      </div>
      <p className="text-xs text-muted-foreground">{DESCRICAO_FINALIDADE_CONSENTIMENTO[finalidade]}</p>
      {atual && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>
            Assinado em {dayjs(atual.obtidoEm).format('DD/MM/YYYY HH:mm')} · termo {atual.versaoTermo}
          </span>
          <Button size="sm" variant="ghost" disabled={verTermo.isPending} onClick={() => verTermo.mutate(atual.anexoTermoId)}>
            Ver termo assinado
          </Button>
          <Button size="sm" variant="outline" disabled={revogar.isPending} onClick={() => revogar.mutate(atual.id)}>
            Revogar
          </Button>
        </div>
      )}
      {atual?.situacao === SituacaoConsentimento.RENOVACAO_NECESSARIA && (
        <p className="text-xs text-destructive">O termo mudou e exige nova assinatura (versão {versaoVigente.versao}).</p>
      )}
      {precisaRegistrar &&
        (aberto ? (
          <div className="space-y-2 rounded-md bg-muted/40 p-2">
            <p className="text-xs text-muted-foreground">
              Termo vigente: <strong>{versaoVigente.versao}</strong> — {versaoVigente.nota}
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <Label htmlFor={`obtido-${finalidade}`}>Assinado em *</Label>
                <Input
                  id={`obtido-${finalidade}`}
                  type="datetime-local"
                  max={dayjs().format('YYYY-MM-DDTHH:mm')}
                  value={obtidoEm}
                  onChange={(e) => setObtidoEm(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`termo-${finalidade}`}>Termo assinado (PDF, JPG ou PNG) *</Label>
                <Input
                  id={`termo-${finalidade}`}
                  type="file"
                  accept={MIME_TERMO_CONSENTIMENTO.join(',')}
                  onChange={(e) => setArquivo(e.target.files?.[0] ?? null)}
                />
              </div>
            </div>
            {arquivoInvalido && <p className="text-xs text-destructive">Envie PDF, JPG ou PNG de até {LIMITE_MB} MB.</p>}
            <div className="flex gap-2">
              <Button size="sm" disabled={!obtidoEm || !arquivo || !!arquivoInvalido || registrar.isPending} onClick={() => registrar.mutate()}>
                {registrar.isPending ? 'Enviando…' : 'Registrar consentimento'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setAberto(false)}>Cancelar</Button>
            </div>
          </div>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setAberto(true)}>
            {atual ? 'Renovar consentimento' : 'Registrar consentimento'}
          </Button>
        ))}
    </div>
  );
}

export function ConsentimentosSecao({ pacienteId }: { pacienteId: string }) {
  const q = useQuery({ queryKey: ['consentimentos-paciente', pacienteId], queryFn: () => consentimentosPacienteApi.listar(pacienteId) });
  const encerrados = (q.data?.historico ?? []).filter((c) => c.revogadoEm || c.substituidoEm);
  return (
    <section aria-label="Consentimentos" className="rounded-xl border border-border bg-card">
      <div className="p-4 pb-2">
        <span className="font-semibold text-foreground">Consentimentos</span>
        <p className="text-xs text-muted-foreground">Um por finalidade, com o termo assinado anexado.</p>
      </div>
      <div className="space-y-3 px-4 pb-4">
        {q.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : q.isError ? (
          <ErroConsulta erro={q.error} refetch={q.refetch} recurso="os consentimentos" />
        ) : (
          <>
            {q.data!.finalidades.map((f) => (
              <CartaoFinalidade key={f.finalidade} pacienteId={pacienteId} finalidade={f.finalidade} versaoVigente={f.versaoVigente} atual={f.atual} />
            ))}
            {encerrados.length > 0 && (
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">Histórico ({encerrados.length})</summary>
                <ul className="mt-2 space-y-1">
                  {encerrados.map((c) => (
                    <li key={c.id}>
                      {ROTULO_FINALIDADE_CONSENTIMENTO[c.finalidade]} — {ROTULO_SITUACAO_CONSENTIMENTO[c.situacao]} em{' '}
                      {dayjs(c.revogadoEm ?? c.substituidoEm).format('DD/MM/YYYY')} (termo {c.versaoTermo})
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </div>
    </section>
  );
}
