import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import {
  ACESSORIOS_DISPOSITIVO,
  ACHADOS_PELE_PERIESTOMAL,
  AVISOS_OSTOMIA,
  BOLSAS_DISPOSITIVO,
  COMPLICACOES_ESTOMA,
  CONSISTENCIAS_EFLUENTE,
  CORES_ESTOMA,
  DESFECHOS_AVALIACAO_ESTOMA,
  FORMAS_ESTOMA,
  JUNCOES_MUCOCUTANEAS,
  PARTICIPANTES_EDUCACAO,
  PLACAS_DISPOSITIVO,
  PROTRUSOES_ESTOMA,
  ROTULO_PROTOCOLO_SERVICO,
  SISTEMAS_DISPOSITIVO,
  TIPOS_EFLUENTE,
  UMIDADES_ESTOMA,
  textoDiasDesdeCirurgia,
  type AvaliacaoEstoma,
  type DispositivoEstoma,
  type ModuloOstomia,
  type SessaoEducacao,
} from '@shared/consulta';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { estomasApi } from '@/api/resources';
import { EstomaCadastro, descreverEstoma } from '@/components/EstomaFormulario';
import type { Estoma, IdentificacaoEstomaRegistrada } from '@/types';

/**
 * Módulo OSTOMIA da etapa Avaliação (5d, classificação OT): uma avaliação por estoma ativo, só registro. Sem escore, sem
 * semáforo, sem alerta por limiar clínico, sem sugestão de produto ou conduta; nada de "precoce/tardia".
 * TODO(conteudo): todos os rótulos abaixo são provisórios e as listas marcadas "protocolo do serviço" precisam de revisão.
 */

const ROTULO: Record<string, string> = {
  ROSA_AVERMELHADA: 'Rosa/avermelhada', PALIDA: 'Pálida', ARROXEADA_ESCURECIDA: 'Arroxeada/escurecida', ESCURA_NEGRA: 'Escura/negra', OUTRA: 'Outra',
  UMIDO: 'Úmido', SECO: 'Seco', REDONDA: 'Redonda', OVAL: 'Oval', IRREGULAR: 'Irregular',
  PROTUSO: 'Protuso', RENTE: 'Rente à pele', RETRAIDO: 'Retraído',
  INTEGRA: 'Íntegra', DESCOLAMENTO_PARCIAL: 'Descolamento parcial', DESCOLAMENTO_TOTAL: 'Descolamento total',
  ERITEMA: 'Eritema', MACERACAO: 'Maceração', EROSAO: 'Erosão', ULCERACAO: 'Ulceração',
  HIPERPLASIA_LESAO_PSEUDOVERRUCOSA: 'Hiperplasia/lesão pseudoverrucosa', DESCAMACAO: 'Descamação', PRURIDO: 'Prurido', DOR: 'Dor', LESAO_POR_ADESIVO: 'Lesão por adesivo',
  FEZES: 'Fezes', URINA: 'Urina', MUCO: 'Muco',
  LIQUIDA: 'Líquida', PASTOSA: 'Pastosa', SEMISSOLIDA: 'Semissólida', FORMADA: 'Formada',
  HERNIA_PERIESTOMAL: 'Hérnia periestomal', PROLAPSO: 'Prolapso', ESTENOSE: 'Estenose', RETRACAO: 'Retração',
  DESCOLAMENTO_MUCOCUTANEO: 'Descolamento mucocutâneo', DERMATITE_PERIESTOMAL: 'Dermatite periestomal', NECROSE: 'Necrose', GRANULOMA: 'Granuloma',
  EDEMA: 'Edema', HEMATOMA: 'Hematoma', TRAUMA_MECANICO: 'Trauma mecânico', ABSCESSO: 'Abscesso', ALERGIA: 'Alergia', DEISCENCIA_SUTURA: 'Deiscência de sutura',
  UMA_PECA: 'Uma peça', DUAS_PECAS: 'Duas peças', PLANA: 'Plana', CONVEXA: 'Convexa', DRENAVEL: 'Drenável', FECHADA: 'Fechada', UROSTOMICA: 'Urostômica',
  PO: 'Pó', PASTA: 'Pasta', ANEL: 'Anel', CINTO: 'Cinto', SELANTE: 'Selante', REMOVEDOR: 'Removedor',
  EM_ACOMPANHAMENTO: 'Em acompanhamento', REVERTIDO: 'Revertido', ENCERRADO: 'Encerrado',
  PACIENTE: 'Paciente', FAMILIAR: 'Familiar', CUIDADOR: 'Cuidador', OUTRO: 'Outro',
};
const r = (v: string) => ROTULO[v] ?? v;
const NENHUM = '__nenhum__';
const PS = ` [${ROTULO_PROTOCOLO_SERVICO}]`;

function Aviso({ children }: { children: ReactNode }) {
  return <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100">{children}</p>;
}

interface Comum { editavel: boolean }

function Texto({ id, rotulo, valor, onChange, editavel, rows = 2 }: Comum & { id: string; rotulo: string; valor?: string; onChange: (v: string | undefined) => void; rows?: number }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      <Textarea id={id} rows={rows} readOnly={!editavel} value={valor ?? ''} onChange={(e) => onChange(e.target.value || undefined)} />
    </div>
  );
}

function Numero({ id, rotulo, valor, onChange, editavel, step }: Comum & { id: string; rotulo: string; valor?: number; onChange: (v: number | undefined) => void; step?: number }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      <Input id={id} type="number" min={0} step={step} readOnly={!editavel} value={valor ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />
    </div>
  );
}

function Opcao({ rotulo, valor, opcoes, onChange, editavel }: Comum & { rotulo: string; valor?: string; opcoes: readonly string[]; onChange: (v: string | undefined) => void }) {
  return (
    <div className="space-y-1">
      <Label>{rotulo}</Label>
      <Select value={valor ?? NENHUM} disabled={!editavel} onValueChange={(v) => onChange(v === NENHUM ? undefined : v)}>
        <SelectTrigger aria-label={rotulo}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={NENHUM}>—</SelectItem>
          {opcoes.map((o) => <SelectItem key={o} value={o}>{r(o)}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

function Multi({ rotulo, valores, opcoes, onChange, editavel, prefixo }: Comum & { rotulo: string; valores?: readonly string[]; opcoes: readonly string[]; onChange: (v: string[] | undefined) => void; prefixo: string }) {
  const atual = valores ?? [];
  const mudar = (novo: string[]) => onChange(novo.length ? novo : undefined);
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">{rotulo}</legend>
      <div className="flex flex-wrap gap-3">
        {opcoes.map((o) => (
          <div key={o} className="flex items-center gap-1.5">
            <Checkbox id={`${prefixo}-${o}`} disabled={!editavel} checked={atual.includes(o)} onCheckedChange={(c) => mudar(c ? [...atual, o] : atual.filter((x) => x !== o))} />
            <Label htmlFor={`${prefixo}-${o}`}>{r(o)}</Label>
          </div>
        ))}
      </div>
    </fieldset>
  );
}

function Bloco({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-2 rounded border border-border p-2">
      <legend className="px-1 text-sm font-medium">{titulo}</legend>
      {children}
    </fieldset>
  );
}

function DispositivoCampos({ id, d, onChange, onRemover, editavel }: Comum & { id: string; d: DispositivoEstoma; onChange: (d: DispositivoEstoma) => void; onRemover: () => void }) {
  const set = <K extends keyof DispositivoEstoma>(k: K, v: DispositivoEstoma[K]) => onChange({ ...d, [k]: v });
  return (
    <div className="space-y-2 rounded border border-dashed border-border p-2">
      <div className="grid gap-2 sm:grid-cols-3">
        <Opcao rotulo="Sistema" editavel={editavel} valor={d.sistema} opcoes={SISTEMAS_DISPOSITIVO} onChange={(v) => set('sistema', v as DispositivoEstoma['sistema'])} />
        <Opcao rotulo="Placa" editavel={editavel} valor={d.placa} opcoes={PLACAS_DISPOSITIVO} onChange={(v) => set('placa', v as DispositivoEstoma['placa'])} />
        <Opcao rotulo="Bolsa" editavel={editavel} valor={d.bolsa} opcoes={BOLSAS_DISPOSITIVO} onChange={(v) => set('bolsa', v as DispositivoEstoma['bolsa'])} />
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <Numero id={`${id}-recorte`} rotulo="Recorte (mm)" editavel={editavel && !d.preCortado} valor={d.recorteMm} onChange={(v) => set('recorteMm', v)} />
        <div className="flex items-end gap-2 pb-2">
          <Checkbox id={`${id}-pre`} disabled={!editavel} checked={!!d.preCortado} onCheckedChange={(c) => onChange({ ...d, preCortado: c ? true : undefined, recorteMm: c ? undefined : d.recorteMm })} />
          <Label htmlFor={`${id}-pre`}>Pré-cortado</Label>
        </div>
        <Numero id={`${id}-troca`} rotulo="Troca a cada (dias)" editavel={editavel} valor={d.trocaACadaDias} onChange={(v) => set('trocaACadaDias', v)} />
      </div>
      <Multi rotulo="Acessórios" prefixo={`${id}-acc`} editavel={editavel} valores={d.acessorios} opcoes={ACESSORIOS_DISPOSITIVO} onChange={(v) => set('acessorios', v as DispositivoEstoma['acessorios'])} />
      <div className="grid gap-2 sm:grid-cols-2">
        <Numero id={`${id}-cod`} rotulo="Código do produto no catálogo" editavel={editavel} valor={d.produtoCodigo} onChange={(v) => set('produtoCodigo', v)} />
        <Texto id={`${id}-desc`} rotulo="Descrição (se não houver código)" editavel={editavel} valor={d.descricao} onChange={(v) => set('descricao', v)} />
      </div>
      {editavel && <Button type="button" size="sm" variant="ghost" onClick={onRemover}><Trash2 className="mr-1 h-4 w-4" /> Remover dispositivo</Button>}
    </div>
  );
}

function AvaliacaoCampos({ idx, av, estoma, snapshot, onChange, editavel }: Comum & { idx: number; av: AvaliacaoEstoma; estoma?: Estoma; snapshot?: IdentificacaoEstomaRegistrada; onChange: (a: AvaliacaoEstoma) => void }) {
  const p = `ost-${idx}`;
  const set = <K extends keyof AvaliacaoEstoma>(k: K, v: AvaliacaoEstoma[K]) => onChange({ ...av, [k]: v });
  const e = av.estoma ?? {};
  const med = e.medida ?? {};
  const pele = av.pelePeriestomal ?? {};
  const ef = av.efluente ?? {};
  const comp = av.complicacoes ?? {};
  const desf = av.desfecho ?? {};
  const ident = snapshot ?? estoma;
  const dias = textoDiasDesdeCirurgia(ident?.dataCirurgia);
  const setMed = (patch: Partial<typeof med>) => set('estoma', { ...e, medida: { ...med, ...patch } });
  const piso = !pele.achados?.includes('INTEGRA');
  return (
    <div className="space-y-3">
      <div className="text-sm font-medium">
        {ident ? descreverEstoma(ident as Estoma) : `Estoma ${av.estomaId}`}
        {dias && <span className="ml-2 text-xs font-normal text-muted-foreground">{dias}</span>}
      </div>
      <Bloco titulo={`Estoma${PS}`}>
        <div className="grid gap-2 sm:grid-cols-3">
          <Opcao rotulo="Cor" editavel={editavel} valor={e.cor} opcoes={CORES_ESTOMA} onChange={(v) => set('estoma', { ...e, cor: v as typeof e.cor })} />
          <Opcao rotulo="Umidade" editavel={editavel} valor={e.umidade} opcoes={UMIDADES_ESTOMA} onChange={(v) => set('estoma', { ...e, umidade: v as typeof e.umidade })} />
          <Opcao rotulo="Forma" editavel={editavel} valor={e.forma} opcoes={FORMAS_ESTOMA} onChange={(v) => set('estoma', { ...e, forma: v as typeof e.forma })} />
          <Opcao rotulo="Protrusão" editavel={editavel} valor={e.protrusao} opcoes={PROTRUSOES_ESTOMA} onChange={(v) => set('estoma', { ...e, protrusao: v as typeof e.protrusao })} />
          <Numero id={`${p}-altura`} rotulo="Altura (cm)" step={0.1} editavel={editavel} valor={e.alturaCm} onChange={(v) => set('estoma', { ...e, alturaCm: v })} />
          <Opcao rotulo="Junção mucocutânea" editavel={editavel} valor={e.juncaoMucocutanea} opcoes={JUNCOES_MUCOCUTANEAS} onChange={(v) => set('estoma', { ...e, juncaoMucocutanea: v as typeof e.juncaoMucocutanea })} />
        </div>
        <div className="grid gap-2 sm:grid-cols-4">
          <Numero id={`${p}-diam`} rotulo="Diâmetro (mm)" editavel={editavel} valor={med.diametroMm} onChange={(v) => setMed({ diametroMm: v })} />
          <Numero id={`${p}-comp`} rotulo="Comprimento (mm)" editavel={editavel} valor={med.comprimentoMm} onChange={(v) => setMed({ comprimentoMm: v })} />
          <Numero id={`${p}-larg`} rotulo="Largura (mm)" editavel={editavel} valor={med.larguraMm} onChange={(v) => setMed({ larguraMm: v })} />
          <div className="space-y-1">
            <Label htmlFor={`${p}-dmed`}>Data da medida</Label>
            <Input id={`${p}-dmed`} type="date" readOnly={!editavel} value={med.dataMedida ?? ''} onChange={(ev) => setMed({ dataMedida: ev.target.value || undefined })} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Informe o diâmetro OU comprimento × largura.</p>
      </Bloco>
      <Bloco titulo={`Pele periestomal${PS}`}>
        <Multi rotulo="Achados" prefixo={`${p}-pele`} editavel={editavel} valores={pele.achados} opcoes={ACHADOS_PELE_PERIESTOMAL} onChange={(v) => set('pelePeriestomal', { ...pele, achados: v as typeof pele.achados })} />
        {piso && (pele.achados?.length ?? 0) > 0 && (
          <Multi
            rotulo="Região (posição no relógio, 1 a 12)"
            prefixo={`${p}-hora`}
            editavel={editavel}
            valores={(pele.regioes ?? []).map((x) => String(x.posicaoHora))}
            opcoes={Array.from({ length: 12 }, (_, i) => String(i + 1))}
            onChange={(v) => set('pelePeriestomal', { ...pele, regioes: v?.map((h) => ({ posicaoHora: Number(h) })).sort((a, b) => a.posicaoHora - b.posicaoHora) })}
          />
        )}
      </Bloco>
      <Bloco titulo={`Efluente${PS}`}>
        <Multi rotulo="Tipo" prefixo={`${p}-efl`} editavel={editavel} valores={ef.tipo} opcoes={TIPOS_EFLUENTE} onChange={(v) => set('efluente', { ...ef, tipo: v as typeof ef.tipo })} />
        <div className="grid gap-2 sm:grid-cols-3">
          <Opcao rotulo="Consistência" editavel={editavel} valor={ef.consistencia} opcoes={CONSISTENCIAS_EFLUENTE} onChange={(v) => set('efluente', { ...ef, consistencia: v as typeof ef.consistencia })} />
          <Numero id={`${p}-vol`} rotulo="Volume em 24 h (mL)" editavel={editavel} valor={ef.volumeMl24h} onChange={(v) => set('efluente', { ...ef, volumeMl24h: v })} />
          <Texto id={`${p}-urina`} rotulo="Aspecto da urina" editavel={editavel} valor={ef.aspectoUrina} onChange={(v) => set('efluente', { ...ef, aspectoUrina: v })} />
        </div>
      </Bloco>
      <Bloco titulo={`Complicações${PS}`}>
        <Multi rotulo="Itens" prefixo={`${p}-comp-i`} editavel={editavel} valores={comp.itens} opcoes={COMPLICACOES_ESTOMA} onChange={(v) => set('complicacoes', { ...comp, itens: v as typeof comp.itens, ...(v?.includes('OUTRA') ? {} : { outraTexto: undefined }) })} />
        {comp.itens?.includes('OUTRA') && <Texto id={`${p}-comp-outra`} rotulo="Descreva a outra complicação" editavel={editavel} valor={comp.outraTexto} onChange={(v) => set('complicacoes', { ...comp, outraTexto: v })} />}
      </Bloco>
      <Bloco titulo="Dispositivos">
        {(av.dispositivos ?? []).map((d, i) => (
          <DispositivoCampos key={i} id={`${p}-disp-${i}`} d={d} editavel={editavel}
            onChange={(nd) => set('dispositivos', (av.dispositivos ?? []).map((x, j) => (j === i ? nd : x)))}
            onRemover={() => set('dispositivos', (av.dispositivos ?? []).filter((_, j) => j !== i))} />
        ))}
        {editavel && <Button type="button" size="sm" variant="outline" onClick={() => set('dispositivos', [...(av.dispositivos ?? []), {}])}><Plus className="mr-1 h-4 w-4" /> Adicionar dispositivo</Button>}
      </Bloco>
      <Bloco titulo="Desfecho desta avaliação *">
        <div className="grid gap-2 sm:grid-cols-2">
          <Opcao rotulo="Situação do estoma" editavel={editavel} valor={desf.situacao} opcoes={DESFECHOS_AVALIACAO_ESTOMA} onChange={(v) => set('desfecho', { situacao: v as typeof desf.situacao, motivo: v === 'ENCERRADO' ? desf.motivo : undefined })} />
          {desf.situacao === 'ENCERRADO' && <Texto id={`${p}-motivo`} rotulo="Motivo do encerramento *" editavel={editavel} valor={desf.motivo} onChange={(v) => set('desfecho', { ...desf, motivo: v })} />}
        </div>
        <p className="text-xs text-muted-foreground">O status do estoma só muda quando a consulta é assinada.</p>
      </Bloco>
    </div>
  );
}

function EducacaoCampos({ sessoes, onChange, editavel }: Comum & { sessoes: SessaoEducacao[]; onChange: (s: SessaoEducacao[]) => void }) {
  const mudar = (i: number, patch: Partial<SessaoEducacao>) => onChange(sessoes.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <Bloco titulo="Educação e autocuidado">
      <Aviso>{AVISOS_OSTOMIA.autocuidado}</Aviso>
      {sessoes.map((s, i) => (
        <div key={i} className="space-y-2 rounded border border-dashed border-border p-2">
          <Texto id={`ost-edu-${i}-temas`} rotulo="Temas" editavel={editavel} valor={s.temas} onChange={(v) => mudar(i, { temas: v })} />
          <Multi rotulo="Participantes" prefixo={`ost-edu-${i}-part`} editavel={editavel} valores={s.participantes} opcoes={PARTICIPANTES_EDUCACAO} onChange={(v) => mudar(i, { participantes: v as SessaoEducacao['participantes'] })} />
          <Texto id={`ost-edu-${i}-mat`} rotulo="Material entregue" editavel={editavel} valor={s.materialEntregue} onChange={(v) => mudar(i, { materialEntregue: v })} />
          <Texto id={`ost-edu-${i}-auto`} rotulo="Descrição do autocuidado (texto livre)" editavel={editavel} rows={3} valor={s.descricaoAutocuidado} onChange={(v) => mudar(i, { descricaoAutocuidado: v })} />
          {editavel && <Button type="button" size="sm" variant="ghost" onClick={() => onChange(sessoes.filter((_, j) => j !== i))}><Trash2 className="mr-1 h-4 w-4" /> Remover sessão</Button>}
        </div>
      ))}
      {editavel && <Button type="button" size="sm" variant="outline" onClick={() => onChange([...sessoes, {}])}><Plus className="mr-1 h-4 w-4" /> Adicionar sessão de educação</Button>}
    </Bloco>
  );
}

export function ModuloOstomiaCampos({
  pacienteId, dados, onChange, editavel, identificacoesEstomas,
}: Comum & { pacienteId: string; dados: ModuloOstomia; onChange: (d: ModuloOstomia) => void; identificacoesEstomas?: IdentificacaoEstomaRegistrada[] }) {
  const [cadastrando, setCadastrando] = useState(false);
  const q = useQuery({ queryKey: ['estomas', pacienteId], queryFn: () => estomasApi.listByPaciente(pacienteId), enabled: !!pacienteId });
  const todos = q.data ?? [];
  const avaliacoes = dados.avaliacoes ?? [];
  const usados = new Set(avaliacoes.map((a) => a.estomaId));
  const ativos = todos.filter((e) => e.status === 'ATIVO' && !usados.has(e.id));
  const setAv = (i: number, a: AvaliacaoEstoma) => onChange({ ...dados, avaliacoes: avaliacoes.map((x, j) => (j === i ? a : x)) });
  const adicionar = (estomaId: string) => {
    onChange({ ...dados, avaliacoes: [...avaliacoes, { estomaId, desfecho: { situacao: 'EM_ACOMPANHAMENTO' } }] });
    setCadastrando(false);
  };
  return (
    <div className="space-y-3">
      {avaliacoes.map((a, i) => (
        <div key={a.estomaId} className="space-y-2 rounded-lg border border-border p-3" data-testid={`avaliacao-estoma-${i}`}>
          <AvaliacaoCampos idx={i} av={a} editavel={editavel} estoma={todos.find((e) => e.id === a.estomaId)}
            snapshot={identificacoesEstomas?.find((x) => x.estomaId === a.estomaId)} onChange={(n) => setAv(i, n)} />
          {editavel && (
            <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ ...dados, avaliacoes: avaliacoes.filter((_, j) => j !== i) })}>
              <Trash2 className="mr-1 h-4 w-4" /> Remover avaliação deste estoma
            </Button>
          )}
        </div>
      ))}
      {editavel && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Estomas do paciente">
            {ativos.map((e) => <Button key={e.id} type="button" size="sm" variant="outline" onClick={() => adicionar(e.id)}>Avaliar: {descreverEstoma(e)}</Button>)}
            <Button type="button" size="sm" onClick={() => setCadastrando((x) => !x)}><Plus className="mr-1 h-4 w-4" /> Cadastrar estoma</Button>
          </div>
          {ativos.length === 0 && avaliacoes.length === 0 && <p className="text-sm text-muted-foreground">Nenhum estoma ativo cadastrado para este paciente.</p>}
          {cadastrando && <EstomaCadastro pacienteId={pacienteId} onCriado={(e) => adicionar(e.id)} onCancelar={() => setCadastrando(false)} />}
        </div>
      )}
      <EducacaoCampos editavel={editavel} sessoes={dados.sessoesEducacao ?? []} onChange={(s) => onChange({ ...dados, sessoesEducacao: s.length ? s : undefined })} />
    </div>
  );
}
