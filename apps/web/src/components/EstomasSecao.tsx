import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { AVISOS_DIREITO9, textoDiasDesdeCirurgia } from '@shared/consulta';
import { ErroConsulta } from '@/components/ErroConsulta';
import { CorrigirEstomaForm, EstomaCadastro, ROTULO_ESTOMA, descreverEstoma } from '@/components/EstomaFormulario';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/use-toast';
import { apiErrorMessage } from '@/api/client';
import { consentimentoComercialApi, estomasApi } from '@/api/resources';
import type { HistoricoEstoma } from '@/types';

/**
 * Estomas do paciente (etapa 5d): ativos primeiro, linha do tempo das avaliações em consultas ASSINADAS, medidas ao longo
 * do tempo (sempre com a data), dispositivos em uso e, se houver, "demarcado × local final" lado a lado.
 * SOMENTE REGISTRO: nenhum escore, semáforo ou alerta por limiar. Visível só para ENFERMEIRO.
 * Inclui o consentimento para compartilhamento comercial (Direito 9) — ausente por padrão.
 */

const r = (v: string) => ROTULO_ESTOMA[v] ?? v;
const fmtData = (d?: string) => (d ? dayjs(d).format('DD/MM/YYYY') : '—');
const fmt = (n?: number) => (n === undefined ? '—' : String(n));

function ConsentimentoComercialBloco({ pacienteId }: { pacienteId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['consentimento-comercial', pacienteId], queryFn: () => consentimentoComercialApi.get(pacienteId) });
  const [obtidoEm, setObtidoEm] = useState('');
  const [destinatario, setDestinatario] = useState('');
  const invalidar = () => void qc.invalidateQueries({ queryKey: ['consentimento-comercial', pacienteId] });
  const registrar = useMutation({
    mutationFn: () => consentimentoComercialApi.registrar(pacienteId, new Date(obtidoEm).toISOString(), destinatario.trim()),
    onSuccess: () => { invalidar(); setObtidoEm(''); setDestinatario(''); toast.success('Consentimento registrado.'); },
    onError: (e) => toast.error('Erro ao registrar o consentimento', apiErrorMessage(e)),
  });
  const revogar = useMutation({
    mutationFn: (id: string) => consentimentoComercialApi.revogar(id),
    onSuccess: () => { invalidar(); toast.success('Consentimento revogado.'); },
    onError: (e) => toast.error('Erro ao revogar o consentimento', apiErrorMessage(e)),
  });
  if (q.isLoading) return <Skeleton className="h-12 w-full" />;
  if (q.isError) return <ErroConsulta erro={q.error} refetch={q.refetch} recurso="o consentimento de compartilhamento" />;
  const vigente = q.data?.vigente;
  return (
    <div className="space-y-2 rounded-lg border border-border p-3" aria-label="Consentimento de compartilhamento comercial">
      <div className="text-sm font-medium">Compartilhamento comercial de dados (fabricante, distribuidor ou fornecedor)</div>
      <p className="text-xs text-muted-foreground">{AVISOS_DIREITO9.termoPendente}</p>
      {vigente ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="secondary">Vigente</Badge>
          <span>obtido em {dayjs(vigente.obtidoEm).format('DD/MM/YYYY HH:mm')} — destinatário: {vigente.destinatario}</span>
          <Button size="sm" variant="outline" disabled={revogar.isPending} onClick={() => revogar.mutate(vigente.id)}>Revogar</Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <Badge variant="outline">Sem consentimento — nenhum dado deste paciente é compartilhado</Badge>
          <div className="space-y-1">
            <Label htmlFor="cc-obtido">Obtido em</Label>
            <Input id="cc-obtido" type="datetime-local" value={obtidoEm} onChange={(e) => setObtidoEm(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="cc-dest">Destinatário autorizado</Label>
            <Input id="cc-dest" value={destinatario} onChange={(e) => setDestinatario(e.target.value)} />
          </div>
          <Button size="sm" disabled={!obtidoEm || !destinatario.trim() || registrar.isPending} onClick={() => registrar.mutate()}>Registrar consentimento</Button>
        </div>
      )}
    </div>
  );
}

function EstomaCartao({ item, pacienteId }: { item: HistoricoEstoma; pacienteId: string }) {
  const [corrigindo, setCorrigindo] = useState(false);
  const { estoma, avaliacoes, medidas, dispositivosEmUso, demarcacao } = item;
  const dias = textoDiasDesdeCirurgia(estoma.dataCirurgia);
  return (
    <li className="space-y-2 rounded-lg border border-border p-3" data-testid={`estoma-${estoma.numero}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex-1 font-medium">{descreverEstoma(estoma)}</span>
        <Badge variant={estoma.status === 'ATIVO' ? 'default' : 'secondary'}>{r(estoma.status)}</Badge>
        {!corrigindo && <Button size="sm" variant="ghost" onClick={() => setCorrigindo(true)}>Corrigir</Button>}
      </div>
      <p className="text-xs text-muted-foreground">
        {r(estoma.permanencia)} · {r(estoma.construcao)}{estoma.construcao === 'OUTRA' && estoma.construcaoOutra ? ` (${estoma.construcaoOutra})` : ''}
        {estoma.dataCirurgia && ` · Cirurgia em ${fmtData(estoma.dataCirurgia)}`}
        {dias && ` · ${dias}`}
        {estoma.motivoEncerramento && ` · Motivo do encerramento: ${estoma.motivoEncerramento}`}
      </p>
      {corrigindo && <CorrigirEstomaForm estoma={estoma} pacienteId={pacienteId} onFechar={() => setCorrigindo(false)} />}
      {estoma.correcoes.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer">Correções ({estoma.correcoes.length})</summary>
          <ul className="mt-1 space-y-1">
            {estoma.correcoes.map((c, i) => (
              <li key={i}>{dayjs(c.em).format('DD/MM/YYYY HH:mm')} — antes: {c.anterior.localizacao} · {r(c.anterior.tipo)} — motivo: {c.motivo}</li>
            ))}
          </ul>
        </details>
      )}
      {demarcacao && (
        <div className="grid gap-2 rounded border border-border p-2 text-sm sm:grid-cols-2" aria-label="Demarcado e local final">
          <div><div className="text-xs text-muted-foreground">Demarcado ({fmtData(demarcacao.data)})</div>{demarcacao.demarcado}</div>
          <div>
            <div className="text-xs text-muted-foreground">Local final{demarcacao.divergeDaDemarcacao ? ` · diverge: ${r(demarcacao.divergeDaDemarcacao)}` : ''}</div>
            {demarcacao.localFinal ?? '—'}
            {demarcacao.divergenciaDescricao && <div className="text-xs text-muted-foreground">{demarcacao.divergenciaDescricao}</div>}
          </div>
        </div>
      )}
      {dispositivosEmUso.length > 0 && (
        <div className="text-sm">
          <div className="text-xs font-medium text-muted-foreground">Dispositivos em uso (última avaliação assinada)</div>
          <ul className="text-xs">
            {dispositivosEmUso.map((d, i) => (
              <li key={i}>
                {[d.sistema && r(d.sistema), d.placa && r(d.placa), d.bolsa && r(d.bolsa), d.preCortado ? 'pré-cortado' : d.recorteMm ? `recorte ${d.recorteMm} mm` : undefined, d.descricao, d.produtoCodigo ? `código ${d.produtoCodigo}` : undefined].filter(Boolean).join(' · ') || 'Dispositivo sem detalhes'}
              </li>
            ))}
          </ul>
        </div>
      )}
      {medidas.length > 0 && (
        <table className="w-full text-xs" aria-label={`Medidas do estoma ${estoma.numero}`}>
          <thead><tr className="text-left text-muted-foreground"><th>Data da medida</th><th>Diâmetro (mm)</th><th>Comprimento × largura (mm)</th></tr></thead>
          <tbody>
            {medidas.map((m, i) => (
              <tr key={i}><td>{fmtData(m.dataMedida)}</td><td>{fmt(m.diametroMm)}</td><td>{m.comprimentoMm !== undefined ? `${m.comprimentoMm} × ${fmt(m.larguraMm)}` : '—'}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {avaliacoes.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhuma avaliação em consulta assinada.</p>
      ) : (
        <ol className="space-y-1 text-sm" aria-label={`Linha do tempo do estoma ${estoma.numero}`}>
          {avaliacoes.map((a) => (
            <li key={a.consultaId} className="flex flex-wrap items-center gap-2 rounded border border-border p-2">
              <span className="font-medium">{dayjs(a.assinadaEm).format('DD/MM/YYYY')}</span>
              {a.avaliacao.desfecho?.situacao && <Badge variant="outline">{r(a.avaliacao.desfecho.situacao)}</Badge>}
              <div className="flex-1" />
              <Link className="text-xs hover:underline" to={`/pacientes/${pacienteId}/consultas/${a.consultaId}`}>Abrir consulta</Link>
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}

export function EstomasSecao({ pacienteId }: { pacienteId: string }) {
  const [cadastrando, setCadastrando] = useState(false);
  const q = useQuery({ queryKey: ['estomas-historico', pacienteId], queryFn: () => estomasApi.historico(pacienteId) });
  const itens = q.data ?? [];
  return (
    <section aria-label="Estomas" className="rounded-xl border border-border bg-card">
      <div className="flex items-center gap-3 p-4">
        <span className="flex-1 font-semibold text-foreground">Estomas {!q.isError && <Badge variant="secondary">{itens.length}</Badge>}</span>
        {!cadastrando && <Button size="sm" variant="outline" onClick={() => setCadastrando(true)}>Cadastrar estoma</Button>}
      </div>
      <div className="space-y-3 px-4 pb-4">
        {cadastrando && <EstomaCadastro pacienteId={pacienteId} onCriado={() => setCadastrando(false)} onCancelar={() => setCadastrando(false)} />}
        <ConsentimentoComercialBloco pacienteId={pacienteId} />
        {q.isLoading ? <Skeleton className="h-16 w-full" /> : q.isError ? (
          <ErroConsulta erro={q.error} refetch={q.refetch} recurso="os estomas" />
        ) : itens.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">Nenhum estoma cadastrado. Cadastre aqui ou pela consulta de enfermagem (módulo Ostomia).</p>
        ) : (
          <ul className="space-y-2">{itens.map((it) => <EstomaCartao key={it.estoma.id} item={it} pacienteId={pacienteId} />)}</ul>
        )}
      </div>
    </section>
  );
}
