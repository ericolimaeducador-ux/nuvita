import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import {
  CONSTRUCOES_ESTOMA,
  DIVERGENCIAS_DEMARCACAO,
  PERMANENCIAS_ESTOMA,
  TIPOS_ESTOMA,
  descricaoDemarcado,
  validarIdentificacaoEstoma,
  validarVinculoDemarcacao,
  type IdentificacaoEstoma,
  type VinculoDemarcacaoEstoma,
} from '@shared/consulta';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/components/ui/use-toast';
import { apiErrorMessage } from '@/api/client';
import { demarcacoesApi, estomasApi } from '@/api/resources';
import type { Estoma } from '@/types';

/**
 * Cadastro de estoma (etapa 5d) e correção versionada da identificação. Só ENFERMEIRO.
 * TODO(conteudo): rótulos provisórios, a revisar com a estomaterapeuta.
 */
export const ROTULO_ESTOMA: Record<string, string> = {
  COLOSTOMIA: 'Colostomia', ILEOSTOMIA: 'Ileostomia', UROSTOMIA: 'Urostomia', OUTRA: 'Outra',
  TEMPORARIA: 'Temporária', DEFINITIVA: 'Definitiva', NAO_INFORMADA: 'Não informada',
  TERMINAL: 'Terminal', EM_ALCA: 'Em alça',
  ATIVO: 'Ativo', REVERTIDO: 'Revertido', ENCERRADO: 'Encerrado',
  SIM: 'Sim', NAO: 'Não', NAO_SE_SABE: 'Não se sabe',
  EM_ACOMPANHAMENTO: 'Em acompanhamento',
  UMA_PECA: 'Uma peça', DUAS_PECAS: 'Duas peças', PLANA: 'Plana', CONVEXA: 'Convexa', DRENAVEL: 'Drenável', FECHADA: 'Fechada', UROSTOMICA: 'Urostômica',
};
const r = (v: string) => ROTULO_ESTOMA[v] ?? v;

export function descreverEstoma(e: Pick<Estoma, 'numero' | 'tipo' | 'tipoOutra' | 'localizacao'>): string {
  return `Estoma ${e.numero} — ${e.tipo === 'OUTRA' ? e.tipoOutra ?? 'Outra' : r(e.tipo)} · ${e.localizacao}`;
}

function Sel({ rotulo, valor, opcoes, onChange }: { rotulo: string; valor?: string; opcoes: readonly string[]; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1">
      <Label>{rotulo}</Label>
      <Select value={valor ?? ''} onValueChange={onChange}>
        <SelectTrigger aria-label={rotulo}><SelectValue /></SelectTrigger>
        <SelectContent>{opcoes.map((o) => <SelectItem key={o} value={o}>{r(o)}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

function CamposIdentificacao({ f, setF, sufixo }: { f: Partial<IdentificacaoEstoma>; setF: (v: Partial<IdentificacaoEstoma>) => void; sufixo: string }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <Sel rotulo="Tipo" valor={f.tipo} opcoes={TIPOS_ESTOMA} onChange={(v) => setF({ ...f, tipo: v as IdentificacaoEstoma['tipo'], tipoOutra: v === 'OUTRA' ? f.tipoOutra : undefined })} />
      {f.tipo === 'OUTRA' && (
        <div className="space-y-1">
          <Label htmlFor={`est-tipo-outra-${sufixo}`}>Descreva o tipo</Label>
          <Input id={`est-tipo-outra-${sufixo}`} value={f.tipoOutra ?? ''} onChange={(e) => setF({ ...f, tipoOutra: e.target.value })} />
        </div>
      )}
      <Sel rotulo="Permanência" valor={f.permanencia} opcoes={PERMANENCIAS_ESTOMA} onChange={(v) => setF({ ...f, permanencia: v as IdentificacaoEstoma['permanencia'] })} />
      <Sel rotulo="Construção" valor={f.construcao} opcoes={CONSTRUCOES_ESTOMA} onChange={(v) => setF({ ...f, construcao: v as IdentificacaoEstoma['construcao'], construcaoOutra: v === 'OUTRA' ? f.construcaoOutra : undefined })} />
      {f.construcao === 'OUTRA' && (
        <div className="space-y-1">
          <Label htmlFor={`est-constr-outra-${sufixo}`}>Descreva a construção</Label>
          <Input id={`est-constr-outra-${sufixo}`} value={f.construcaoOutra ?? ''} onChange={(e) => setF({ ...f, construcaoOutra: e.target.value })} />
        </div>
      )}
      <div className="space-y-1">
        <Label htmlFor={`est-data-${sufixo}`}>Data da cirurgia (opcional)</Label>
        <Input id={`est-data-${sufixo}`} type="date" max={dayjs().format('YYYY-MM-DD')} value={f.dataCirurgia ?? ''} onChange={(e) => setF({ ...f, dataCirurgia: e.target.value || undefined })} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`est-loc-${sufixo}`}>Localização</Label>
        <Input id={`est-loc-${sufixo}`} value={f.localizacao ?? ''} onChange={(e) => setF({ ...f, localizacao: e.target.value })} />
      </div>
    </div>
  );
}

/** Cadastro de um estoma novo (com vínculo opcional a uma demarcação ASSINADA). */
export function EstomaCadastro({ pacienteId, onCriado, onCancelar }: { pacienteId: string; onCriado?: (e: Estoma) => void; onCancelar?: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState<Partial<IdentificacaoEstoma>>({});
  const [v, setV] = useState<VinculoDemarcacaoEstoma>({});
  const demQ = useQuery({ queryKey: ['demarcacoes', pacienteId], queryFn: () => demarcacoesApi.listByPaciente(pacienteId) });
  const assinadas = (demQ.data ?? []).filter((d) => d.status === 'ASSINADA');
  const escolhida = assinadas.find((d) => d.id === v.demarcacaoId);
  const erros = [...validarIdentificacaoEstoma(f), ...(v.demarcacaoId ? validarVinculoDemarcacao(v) : [])];
  const criar = useMutation({
    mutationFn: () => estomasApi.create(pacienteId, { ...(f as IdentificacaoEstoma), ...(v.demarcacaoId ? v : {}) }),
    onSuccess: (e) => {
      void qc.invalidateQueries({ queryKey: ['estomas', pacienteId] });
      void qc.invalidateQueries({ queryKey: ['estomas-historico', pacienteId] });
      toast.success(`Estoma ${e.numero} cadastrado.`);
      onCriado?.(e);
    },
    onError: (e) => toast.error('Erro ao cadastrar o estoma', apiErrorMessage(e)),
  });
  return (
    <fieldset className="space-y-2 rounded border border-border p-3" aria-label="Cadastrar estoma">
      <legend className="px-1 text-sm font-medium">Cadastrar estoma</legend>
      <CamposIdentificacao f={f} setF={setF} sufixo="novo" />
      {assinadas.length > 0 && (
        <div className="space-y-2 rounded border border-dashed border-border p-2">
          <Label>Demarcação pré-operatória (opcional)</Label>
          <Select value={v.demarcacaoId ?? '__nenhuma__'} onValueChange={(id) => setV(id === '__nenhuma__' ? {} : { demarcacaoId: id })}>
            <SelectTrigger aria-label="Demarcação pré-operatória"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__nenhuma__">Sem demarcação</SelectItem>
              {assinadas.map((d) => <SelectItem key={d.id} value={d.id}>{dayjs(d.conteudo.data).format('DD/MM/YYYY')} — {descricaoDemarcado(d.conteudo)}</SelectItem>)}
            </SelectContent>
          </Select>
          {escolhida && (
            <>
              <p className="text-xs text-muted-foreground">Local demarcado: {descricaoDemarcado(escolhida.conteudo)}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="est-local-final">Local final do estoma</Label>
                  <Input id="est-local-final" value={v.localFinal ?? ''} onChange={(e) => setV({ ...v, localFinal: e.target.value })} />
                </div>
                <Sel rotulo="O local final diverge do demarcado?" valor={v.divergeDaDemarcacao} opcoes={DIVERGENCIAS_DEMARCACAO} onChange={(x) => setV({ ...v, divergeDaDemarcacao: x as VinculoDemarcacaoEstoma['divergeDaDemarcacao'], divergenciaDescricao: x === 'SIM' ? v.divergenciaDescricao : undefined })} />
              </div>
              {v.divergeDaDemarcacao === 'SIM' && (
                <div className="space-y-1">
                  <Label htmlFor="est-diverge-desc">Descreva a divergência</Label>
                  <Textarea id="est-diverge-desc" rows={2} value={v.divergenciaDescricao ?? ''} onChange={(e) => setV({ ...v, divergenciaDescricao: e.target.value })} />
                </div>
              )}
            </>
          )}
        </div>
      )}
      <div className="flex gap-2">
        <Button type="button" size="sm" disabled={erros.length > 0 || criar.isPending} onClick={() => criar.mutate()}>Cadastrar estoma</Button>
        {onCancelar && <Button type="button" size="sm" variant="ghost" onClick={onCancelar}>Cancelar</Button>}
      </div>
    </fieldset>
  );
}

/** Correção versionada (motivo obrigatório; fica no histórico). Vínculo com a demarcação não é corrigível. */
export function CorrigirEstomaForm({ estoma, pacienteId, onFechar }: { estoma: Estoma; pacienteId: string; onFechar: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState<Partial<IdentificacaoEstoma>>({
    tipo: estoma.tipo, tipoOutra: estoma.tipoOutra, permanencia: estoma.permanencia, construcao: estoma.construcao,
    construcaoOutra: estoma.construcaoOutra, dataCirurgia: estoma.dataCirurgia, localizacao: estoma.localizacao,
  });
  const [motivo, setMotivo] = useState('');
  const salvar = useMutation({
    mutationFn: () => estomasApi.corrigir(estoma.id, { ...(f as IdentificacaoEstoma), motivo, versao: estoma.versao }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['estomas', pacienteId] });
      void qc.invalidateQueries({ queryKey: ['estomas-historico', pacienteId] });
      toast.success('Correção registrada no histórico do estoma.');
      onFechar();
    },
    onError: (e) => toast.error('Erro ao corrigir o estoma', apiErrorMessage(e)),
  });
  const erros = validarIdentificacaoEstoma(f);
  return (
    <fieldset className="space-y-2 rounded border border-border p-2" aria-label={`Corrigir estoma ${estoma.numero}`}>
      <legend className="px-1 text-sm font-medium">Corrigir identificação (fica no histórico)</legend>
      <CamposIdentificacao f={f} setF={setF} sufixo={estoma.id} />
      <div className="space-y-1">
        <Label htmlFor={`est-motivo-${estoma.id}`}>Motivo da correção (mínimo de 10 caracteres)</Label>
        <Textarea id={`est-motivo-${estoma.id}`} rows={2} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={erros.length > 0 || motivo.trim().length < 10 || salvar.isPending} onClick={() => salvar.mutate()}>Salvar correção</Button>
        <Button size="sm" variant="ghost" onClick={onFechar}>Cancelar</Button>
      </div>
    </fieldset>
  );
}
