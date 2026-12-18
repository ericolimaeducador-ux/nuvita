import {
  MOTIVO_NAO_REALIZADO_MIN,
  ROTULO_ITEM_COMPLETUDE,
  ROTULO_SITUACAO_FALTA,
  SituacaoFalta,
  validarMarcacoesFalta,
  type ItemCompletude,
  type MarcacaoFalta,
} from '@shared/consulta';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

// R2d — política de completude (decisão do Erico, 18/12/2026): na assinatura, cada item-chave vazio é marcado como
// "não se aplica" (sem motivo) ou "não realizado" (motivo ≥ 10). A regra é a mesma da API (@shared/consulta).

export type EstadoMarcacoes = Partial<Record<ItemCompletude, { situacao?: SituacaoFalta; motivo: string }>>;

/** Converte o estado da tela no que a API recebe e diz se está tudo marcado corretamente. */
export function marcacoesParaEnvio(faltantes: readonly ItemCompletude[], estado: EstadoMarcacoes): { ok: boolean; completude: MarcacaoFalta[] } {
  const lista = faltantes.map((item) => {
    const m = estado[item];
    return m?.situacao === SituacaoFalta.NAO_REALIZADO
      ? { item, situacao: m.situacao, motivo: m.motivo }
      : { item, situacao: m?.situacao };
  });
  const r = validarMarcacoesFalta(faltantes, lista);
  return { ok: r.erros.length === 0, completude: r.marcacoes };
}

export function MarcacaoFaltas({
  faltantes,
  estado,
  onChange,
}: {
  faltantes: readonly ItemCompletude[];
  estado: EstadoMarcacoes;
  onChange: (e: EstadoMarcacoes) => void;
}) {
  if (faltantes.length === 0) {
    return <p className="text-sm text-emerald-700">Todos os itens-chave da consulta foram preenchidos.</p>;
  }
  const mudar = (item: ItemCompletude, parcial: Partial<{ situacao: SituacaoFalta; motivo: string }>) =>
    onChange({ ...estado, [item]: { motivo: '', ...estado[item], ...parcial } });

  return (
    <fieldset className="space-y-3 rounded-lg border border-amber-300 bg-amber-50/60 p-3 dark:bg-amber-950/30">
      <legend className="px-1 text-sm font-medium">Itens não preenchidos ({faltantes.length})</legend>
      <p className="text-xs text-muted-foreground">
        Marque cada item. A marcação fica registrada na consulta e entra no selo de integridade.
      </p>
      {faltantes.map((item) => {
        const m = estado[item];
        const motivoCurto = m?.situacao === SituacaoFalta.NAO_REALIZADO && m.motivo.trim().length < MOTIVO_NAO_REALIZADO_MIN;
        return (
          <div key={item} className="space-y-1.5" role="group" aria-label={ROTULO_ITEM_COMPLETUDE[item]}>
            <div className="text-sm font-medium">{ROTULO_ITEM_COMPLETUDE[item]}</div>
            <div className="flex flex-wrap gap-4">
              {[SituacaoFalta.NAO_SE_APLICA, SituacaoFalta.NAO_REALIZADO].map((s) => (
                <label key={s} className="inline-flex items-center gap-1.5 text-sm">
                  <input type="radio" name={`falta-${item}`} checked={m?.situacao === s} onChange={() => mudar(item, { situacao: s })} />
                  {ROTULO_SITUACAO_FALTA[s]}
                </label>
              ))}
            </div>
            {m?.situacao === SituacaoFalta.NAO_REALIZADO && (
              <div className="space-y-1">
                <Label htmlFor={`motivo-${item}`} className="text-xs">Por que não foi realizado? *</Label>
                <Textarea id={`motivo-${item}`} rows={2} maxLength={500} value={m.motivo} onChange={(e) => mudar(item, { motivo: e.target.value })} />
                {motivoCurto && <p className="text-xs text-destructive">Mínimo de {MOTIVO_NAO_REALIZADO_MIN} caracteres.</p>}
              </div>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}

/** Consulta assinada: o que foi marcado como falta na assinatura (somente leitura). */
export function CompletudeRegistrada({ completude }: { completude?: MarcacaoFalta[] }) {
  if (!completude?.length) return null;
  return (
    <section aria-label="Itens marcados na assinatura" className="space-y-2 rounded-xl border border-border bg-card p-4">
      <h3 className="text-sm font-medium">Itens não preenchidos, marcados na assinatura</h3>
      <ul className="space-y-1 text-sm">
        {completude.map((m) => (
          <li key={m.item}>
            <span className="font-medium">{ROTULO_ITEM_COMPLETUDE[m.item]}:</span> {ROTULO_SITUACAO_FALTA[m.situacao]}
            {m.motivo ? ` — ${m.motivo}` : ''}
          </li>
        ))}
      </ul>
    </section>
  );
}
