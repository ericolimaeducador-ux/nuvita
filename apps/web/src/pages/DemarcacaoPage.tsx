import { useMemo, useState } from 'react';
import type { AxiosError } from 'axios';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { ArrowLeft, Plus, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react';
import {
  AVISOS_DEMARCACAO,
  POSICOES_EXAMINADAS,
  TIPOS_ESTOMA,
  avisosDemarcacao,
  validarConteudoDemarcacao,
  type ConteudoDemarcacao,
  type LocalDemarcacao,
} from '@shared/consulta';
import { ErroConsulta } from '@/components/ErroConsulta';
import { PageHeader } from '@/components/PageHeader';
import { ROTULO_ESTOMA } from '@/components/EstomaFormulario';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/components/ui/use-toast';
import { apiErrorMessage } from '@/api/client';
import { demarcacoesApi } from '@/api/resources';
import type { Demarcacao } from '@/types';
import { useAuth } from '@/auth/AuthContext';
import { AvisoConflitoRascunho, IndicadorRascunho } from '@/components/RascunhoStatus';
import { RascunhoEmConflitoError, useRascunhoProtegido } from '@/lib/useRascunhoProtegido';

/**
 * Demarcação pré-operatória do local do estoma (etapa 5d). Registro clínico próprio: rascunho do autor -> assinada (selo de
 * integridade, NÃO é assinatura digital) -> travada; depois só por adendo. Só ENFERMEIRO.
 * TODO(legal): competência do enfermeiro para demarcação no Brasil não verificada (aviso fixo abaixo).
 * TODO(conteudo): rótulos provisórios.
 */

const ROTULO_POSICAO: Record<string, string> = { EM_PE: 'Em pé', DEITADO: 'Deitado', SENTADO: 'Sentado', INCLINADO: 'Inclinado' };
const NENHUM = '__nenhum__';

function FotoMiniatura({ demarcacaoId, anexoId }: { demarcacaoId: string; anexoId: string }) {
  const q = useQuery({ queryKey: ['demarcacao-foto', demarcacaoId, anexoId], queryFn: () => demarcacoesApi.urlFoto(demarcacaoId, anexoId), staleTime: 4 * 60_000 });
  if (!q.data) return <span className="text-xs text-muted-foreground">Foto…</span>;
  return <img src={q.data.accessUrl} alt="Foto do local demarcado" className="h-20 rounded border border-border" />;
}

function LocalCampos({ i, l, demarcacaoId, editavel, onChange, onRemover }: { i: number; l: LocalDemarcacao; demarcacaoId?: string; editavel: boolean; onChange: (l: LocalDemarcacao) => void; onRemover: () => void }) {
  const enviar = useMutation({
    mutationFn: (file: File) => demarcacoesApi.enviarFoto(demarcacaoId!, file),
    onSuccess: (a) => { onChange({ ...l, fotos: [...(l.fotos ?? []), a.id] }); toast.success('Foto enviada.', 'Ela é vinculada ao local no próximo salvamento automático.'); },
    onError: (e) => toast.error('Não foi possível enviar a foto', apiErrorMessage(e)),
  });
  return (
    <div className="space-y-2 rounded border border-border p-2" data-testid={`local-${i}`}>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`loc-desc-${i}`}>Local {i + 1}</Label>
          <Input id={`loc-desc-${i}`} readOnly={!editavel} value={l.descricao} onChange={(e) => onChange({ ...l, descricao: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`loc-pos-${i}`}>Posição em que foi marcado</Label>
          <Input id={`loc-pos-${i}`} readOnly={!editavel} value={l.posicao ?? ''} onChange={(e) => onChange({ ...l, posicao: e.target.value || undefined })} />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Checkbox id={`loc-prim-${i}`} disabled={!editavel} checked={l.primeiraEscolha} onCheckedChange={(c) => onChange({ ...l, primeiraEscolha: !!c })} />
        <Label htmlFor={`loc-prim-${i}`}>Primeira escolha</Label>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`loc-obs-${i}`}>Observações</Label>
        <Textarea id={`loc-obs-${i}`} rows={2} readOnly={!editavel} value={l.observacoes ?? ''} onChange={(e) => onChange({ ...l, observacoes: e.target.value || undefined })} />
      </div>
      {demarcacaoId && (
        <div className="space-y-1">
          <div className="flex flex-wrap gap-2">{(l.fotos ?? []).map((f) => <FotoMiniatura key={f} demarcacaoId={demarcacaoId} anexoId={f} />)}</div>
          {editavel && (
            <Input aria-label={`Enviar foto do local ${i + 1}`} type="file" accept="image/jpeg,image/png" disabled={enviar.isPending}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) enviar.mutate(f); e.target.value = ''; }} />
          )}
          {editavel && <p className="text-xs text-muted-foreground">Foto só com consentimento de imagem vigente do paciente.</p>}
        </div>
      )}
      {editavel && <Button type="button" size="sm" variant="ghost" onClick={onRemover}><Trash2 className="mr-1 h-4 w-4" /> Remover local</Button>}
    </div>
  );
}

const vazio = (): Partial<ConteudoDemarcacao> => ({ data: dayjs().format('YYYY-MM-DD'), posicoesExaminadas: [], locais: [] });

export function DemarcacaoPage() {
  const { id: pacienteId = '', demarcacaoId = '' } = useParams();
  const nova = demarcacaoId === 'nova';
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['demarcacao', demarcacaoId], queryFn: () => demarcacoesApi.get(demarcacaoId), enabled: !nova });
  const { user } = useAuth();
  const [assinando, setAssinando] = useState(false);
  const [adendoAberto, setAdendoAberto] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [texto, setTexto] = useState('');

  const d = q.data;
  const assinada = d?.status === 'ASSINADA';
  // Só o autor edita (a API já recusa os demais; sem esta trava o salvamento automático tentaria e falharia em loop).
  const editavel = nova || (d?.status === 'RASCUNHO' && d.realizadaPor === user?.id);
  const revalidar = () => { void qc.invalidateQueries({ queryKey: ['demarcacao', demarcacaoId] }); void qc.invalidateQueries({ queryKey: ['demarcacoes', pacienteId] }); };

  // R2c: rascunho protegido. Na "nova" não há registro ainda: começa vazio e só é criado pelo botão (sem automático).
  const novaSintetica = useMemo(() => ({ conteudo: vazio(), versao: 0 }) as unknown as Demarcacao, []);
  const rascunho = useRascunhoProtegido<Partial<ConteudoDemarcacao>, Demarcacao>({
    chave: demarcacaoId,
    servidor: nova ? novaSintetica : d,
    extrair: (x) => x.conteudo,
    versaoDe: (x) => x.versao,
    salvar: (f, v) => demarcacoesApi.salvar(demarcacaoId, f, v),
    buscar: async () => (await q.refetch()).data,
    ehConflito: (e) => (e as AxiosError)?.response?.status === 409,
    ativo: !nova && editavel && !assinando,
    podeSalvar: (f) => validarConteudoDemarcacao(f, false).length === 0,
    aoSalvar: () => void qc.invalidateQueries({ queryKey: ['demarcacoes', pacienteId] }),
  });
  const c = rascunho.form ?? vazio();
  const setC = (novo: Partial<ConteudoDemarcacao>) => rascunho.setForm(novo);
  const conflito = (e: unknown, titulo: string) => {
    if (e instanceof RascunhoEmConflitoError || (e as AxiosError)?.response?.status === 409) {
      // NÃO recarrega por cima do texto: o aviso no topo deixa o enfermeiro escolher a versão.
      setAssinando(false);
      toast.error('Alterada em outra tela', 'Seu texto foi mantido nesta tela. Nada foi gravado.');
    } else toast.error(titulo, apiErrorMessage(e));
  };
  const resolverConflito = useMutation({
    mutationFn: async (manter: boolean) => {
      if (manter) await rascunho.gravarMeuTextoPorCima();
      else await rascunho.recarregarDoServidor();
    },
    onSuccess: (_r, manter) => toast.success(manter ? 'Texto desta tela gravado.' : 'Versão atual carregada.'),
    onError: (e) => conflito(e, 'Erro ao resolver o conflito'),
  });
  const criar = useMutation({
    mutationFn: () => demarcacoesApi.create(pacienteId, c),
    onSuccess: (n) => { toast.success('Rascunho criado.'); void qc.invalidateQueries({ queryKey: ['demarcacoes', pacienteId] }); nav(`/pacientes/${pacienteId}/demarcacoes/${n.id}`, { replace: true }); },
    onError: (e) => toast.error('Erro ao criar a demarcação', apiErrorMessage(e)),
  });
  const salvar = useMutation({
    mutationFn: () => rascunho.salvarAgora(),
    onSuccess: () => toast.success('Rascunho salvo.'),
    onError: (e) => conflito(e, 'Erro ao salvar o rascunho'),
  });
  const assinar = useMutation({
    // R2c: espera o salvamento automático em andamento e grava o que falta; assina a versão certa.
    mutationFn: async () => demarcacoesApi.assinar(demarcacaoId, await rascunho.salvarAgora()),
    onSuccess: () => { setAssinando(false); toast.success('Demarcação assinada.'); revalidar(); },
    onError: (e) => conflito(e, 'Erro ao assinar'),
  });
  const adendo = useMutation({
    mutationFn: () => demarcacoesApi.adendo(demarcacaoId, motivo.trim(), texto),
    onSuccess: () => { toast.success('Adendo registrado.'); setAdendoAberto(false); setMotivo(''); setTexto(''); revalidar(); },
    onError: (e) => toast.error('Erro ao registrar o adendo', apiErrorMessage(e)),
  });

  if (!nova && q.isLoading) return <Skeleton className="h-40 w-full" />;
  if (!nova && q.isError) return <ErroConsulta erro={q.error} refetch={q.refetch} recurso="a demarcação" />;

  const locais = c.locais ?? [];
  const posicoes = (c.posicoesExaminadas ?? []) as string[];
  const errosAssinar = validarConteudoDemarcacao(c, true);
  const errosRascunho = validarConteudoDemarcacao(c, false);
  return (
    <div className="space-y-4">
      <PageHeader title="Demarcação pré-operatória" description="Registro do local do estoma antes da cirurgia." />
      <Link to={`/pacientes/${pacienteId}`} className="inline-flex items-center gap-1 text-sm hover:underline"><ArrowLeft className="h-4 w-4" /> Voltar ao paciente</Link>

      <div role="note" className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">{AVISOS_DEMARCACAO.competenciaLegal}</div>

      {assinada && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge>Assinada</Badge>
          {d?.integridade === 'VALIDA' && <span className="flex items-center gap-1 text-muted-foreground"><ShieldCheck className="h-4 w-4" /> Selo de integridade confere (não é assinatura digital)</span>}
          {d?.assinatura && <span className="text-muted-foreground">Assinada em {dayjs(d.assinatura.dataAssinatura).format('DD/MM/YYYY HH:mm')} · {d.assinatura.coren}</span>}
        </div>
      )}
      {rascunho.estado === 'conflito' && (
        <AvisoConflitoRascunho
          registro="demarcação"
          ocupado={resolverConflito.isPending}
          onCarregarServidor={() => resolverConflito.mutate(false)}
          onGravarPorCima={() => resolverConflito.mutate(true)}
        />
      )}
      {assinada && d?.integridade === 'FALHA' && (
        <div role="alert" className="flex items-center gap-3 rounded-lg border-2 border-destructive bg-destructive/10 p-3 text-sm font-medium text-destructive">
          <ShieldAlert className="h-5 w-5 shrink-0" />
          <span>Selo de integridade NÃO confere: o conteúdo gravado difere do que foi selado na assinatura. Comunique o responsável técnico.</span>
        </div>
      )}

      <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label="Conteúdo da demarcação">
        <div className="grid gap-2 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="dem-data">Data</Label>
            <Input id="dem-data" type="date" readOnly={!editavel} max={dayjs().format('YYYY-MM-DD')} value={c.data ?? ''} onChange={(e) => setC({ ...c, data: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="dem-cir">Cirurgia prevista</Label>
            <Input id="dem-cir" readOnly={!editavel} value={c.cirurgiaPrevista ?? ''} onChange={(e) => setC({ ...c, cirurgiaPrevista: e.target.value || undefined })} />
          </div>
          <div className="space-y-1">
            <Label>Tipo previsto</Label>
            <Select value={c.tipoPrevisto ?? NENHUM} disabled={!editavel} onValueChange={(v) => setC({ ...c, tipoPrevisto: v === NENHUM ? undefined : (v as ConteudoDemarcacao['tipoPrevisto']), tipoPrevistoOutra: v === 'OUTRA' ? c.tipoPrevistoOutra : undefined })}>
              <SelectTrigger aria-label="Tipo previsto"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NENHUM}>—</SelectItem>
                {TIPOS_ESTOMA.map((t) => <SelectItem key={t} value={t}>{ROTULO_ESTOMA[t]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        {c.tipoPrevisto === 'OUTRA' && (
          <div className="space-y-1">
            <Label htmlFor="dem-outra">Descreva o tipo previsto</Label>
            <Input id="dem-outra" readOnly={!editavel} value={c.tipoPrevistoOutra ?? ''} onChange={(e) => setC({ ...c, tipoPrevistoOutra: e.target.value })} />
          </div>
        )}
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">Posições examinadas</legend>
          <div className="flex flex-wrap gap-3">
            {POSICOES_EXAMINADAS.map((p) => (
              <div key={p} className="flex items-center gap-1.5">
                <Checkbox id={`dem-pos-${p}`} disabled={!editavel} checked={posicoes.includes(p)}
                  onCheckedChange={(on) => setC({ ...c, posicoesExaminadas: (on ? [...posicoes, p] : posicoes.filter((x) => x !== p)) as ConteudoDemarcacao['posicoesExaminadas'] })} />
                <Label htmlFor={`dem-pos-${p}`}>{ROTULO_POSICAO[p]}</Label>
              </div>
            ))}
          </div>
          {avisosDemarcacao(posicoes).map((a) => <p key={a} role="note" className="text-xs text-amber-900 dark:text-amber-100">{a}</p>)}
        </fieldset>
        <div className="space-y-2">
          <div className="text-sm font-medium">Locais demarcados</div>
          {locais.map((l, i) => (
            <LocalCampos key={i} i={i} l={l} demarcacaoId={nova ? undefined : demarcacaoId} editavel={editavel}
              onChange={(nl) => setC({ ...c, locais: locais.map((x, j) => (j === i ? nl : x)) })}
              onRemover={() => setC({ ...c, locais: locais.filter((_, j) => j !== i) })} />
          ))}
          {editavel && <Button type="button" size="sm" variant="outline" onClick={() => setC({ ...c, locais: [...locais, { descricao: '', primeiraEscolha: false }] })}><Plus className="mr-1 h-4 w-4" /> Adicionar local</Button>}
        </div>
        {editavel && errosRascunho.length > 0 && <p className="text-xs text-destructive">Revise: {errosRascunho.join(' · ')}</p>}
        {editavel && (
          <div className="flex flex-wrap gap-2">
            {nova ? (
              <Button disabled={errosRascunho.length > 0 || criar.isPending} onClick={() => criar.mutate()}>Criar rascunho</Button>
            ) : (
              <>
                <IndicadorRascunho estado={rascunho.estado} ultimoSalvoEm={rascunho.ultimoSalvoEm} />
                <Button variant="outline" disabled={errosRascunho.length > 0 || salvar.isPending || rascunho.estado === 'conflito'} onClick={() => salvar.mutate()}>Salvar rascunho</Button>
                <Button disabled={errosAssinar.length > 0 || assinar.isPending} onClick={() => setAssinando(true)}>Assinar</Button>
              </>
            )}
          </div>
        )}
      </section>

      {assinada && (
        <section className="space-y-2 rounded-xl border border-border bg-card p-4" aria-label="Adendos">
          <div className="flex items-center gap-2">
            <div className="flex-1 font-medium">Adendos</div>
            <Button size="sm" variant="outline" onClick={() => setAdendoAberto(true)}>Novo adendo</Button>
          </div>
          {(d?.adendos ?? []).length === 0 ? <p className="text-sm text-muted-foreground">Nenhum adendo. Depois de assinada, a demarcação só muda por adendo.</p> : (
            <ol className="space-y-1 text-sm">{(d?.adendos ?? []).map((a) => <li key={a.id} className="rounded border border-border p-2"><div className="text-xs text-muted-foreground">#{a.numero} · {dayjs(a.criadoEm).format('DD/MM/YYYY HH:mm')} · {a.motivo}</div>{a.texto}</li>)}</ol>
          )}
        </section>
      )}

      <Dialog open={assinando} onOpenChange={setAssinando}>
        <DialogContent>
          <DialogHeader><DialogTitle>Assinar a demarcação</DialogTitle></DialogHeader>
          <p className="text-sm">Depois de assinada, o conteúdo fica travado; correções só por adendo. O selo de integridade não é assinatura digital.</p>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAssinando(false)}>Cancelar</Button>
            <Button disabled={assinar.isPending} onClick={() => assinar.mutate()}>{assinar.isPending ? 'Assinando…' : 'Confirmar assinatura'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={adendoAberto} onOpenChange={setAdendoAberto}>
        <DialogContent>
          <DialogHeader><DialogTitle>Novo adendo</DialogTitle></DialogHeader>
          <div className="space-y-2">
            <div className="space-y-1"><Label htmlFor="adm">Motivo (mínimo de 10 caracteres)</Label><Input id="adm" value={motivo} onChange={(e) => setMotivo(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="adt">Texto</Label><Textarea id="adt" rows={4} value={texto} onChange={(e) => setTexto(e.target.value)} /></div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAdendoAberto(false)}>Cancelar</Button>
            <Button disabled={motivo.trim().length < 10 || !texto.trim() || adendo.isPending} onClick={() => adendo.mutate()}>Registrar adendo</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
