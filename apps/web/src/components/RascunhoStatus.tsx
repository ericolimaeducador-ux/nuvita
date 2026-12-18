import dayjs from 'dayjs';
import { AlertTriangle, CheckCircle2, CircleDot, Loader2, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { EstadoRascunho } from '@/lib/useRascunhoProtegido';

// R2c — indicador do rascunho protegido e aviso de conflito (consulta e demarcação).

export function IndicadorRascunho({ estado, ultimoSalvoEm }: { estado: EstadoRascunho; ultimoSalvoEm: Date | null }) {
  const base = 'inline-flex items-center gap-1.5 text-xs';
  switch (estado) {
    case 'salvando':
      return <span role="status" className={`${base} text-muted-foreground`}><Loader2 className="h-3.5 w-3.5 animate-spin" /> Salvando…</span>;
    case 'alterado':
      return <span role="status" className={`${base} text-amber-700`}><CircleDot className="h-3.5 w-3.5" /> Alterações não salvas</span>;
    case 'erro':
      return (
        <span role="status" className={`${base} text-destructive`}>
          <WifiOff className="h-3.5 w-3.5" /> Não foi possível salvar. Nova tentativa em instantes.
        </span>
      );
    case 'conflito':
      return <span role="status" className={`${base} text-destructive`}><AlertTriangle className="h-3.5 w-3.5" /> Não salvo: alterado em outra tela</span>;
    default:
      return (
        <span role="status" className={`${base} text-emerald-700`}>
          <CheckCircle2 className="h-3.5 w-3.5" /> {ultimoSalvoEm ? `Salvo às ${dayjs(ultimoSalvoEm).format('HH:mm')}` : 'Salvo'}
        </span>
      );
  }
}

/** 409: outra tela salvou antes. O texto desta tela fica; o usuário escolhe o que fazer. */
export function AvisoConflitoRascunho({
  registro,
  onCarregarServidor,
  onGravarPorCima,
  ocupado,
}: {
  registro: 'consulta' | 'demarcação';
  onCarregarServidor: () => void;
  onGravarPorCima: () => void;
  ocupado?: boolean;
}) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive bg-destructive/10 p-3 text-sm">
      <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
      <span className="flex-1">
        A {registro} foi alterada em outra tela (outra aba ou outro computador) e o salvamento automático parou. O texto desta tela
        foi mantido. Escolha qual versão fica.
      </span>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={ocupado} onClick={onCarregarServidor}>
          Carregar a outra versão (descarta o texto desta tela)
        </Button>
        <Button size="sm" disabled={ocupado} onClick={onGravarPorCima}>
          Manter o texto desta tela (grava por cima)
        </Button>
      </div>
    </div>
  );
}
