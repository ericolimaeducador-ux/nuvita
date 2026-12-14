import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { descricaoDemarcado } from '@shared/consulta';
import { ErroConsulta } from '@/components/ErroConsulta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { demarcacoesApi } from '@/api/resources';

/** Demarcações pré-operatórias do paciente (etapa 5d): lista somente leitura; criar/assinar/adendo na tela da demarcação. */
export function DemarcacoesSecao({ pacienteId }: { pacienteId: string }) {
  const q = useQuery({ queryKey: ['demarcacoes', pacienteId], queryFn: () => demarcacoesApi.listByPaciente(pacienteId) });
  const itens = q.data ?? [];
  return (
    <section aria-label="Demarcações" className="rounded-xl border border-border bg-card">
      <div className="flex items-center gap-3 p-4">
        <span className="flex-1 font-semibold text-foreground">Demarcações {!q.isError && <Badge variant="secondary">{itens.length}</Badge>}</span>
        <Button asChild size="sm" variant="outline"><Link to={`/pacientes/${pacienteId}/demarcacoes/nova`}>Nova demarcação</Link></Button>
      </div>
      <div className="px-4 pb-4">
        {q.isLoading ? <Skeleton className="h-12 w-full" /> : q.isError ? (
          <ErroConsulta erro={q.error} refetch={q.refetch} recurso="as demarcações" />
        ) : itens.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">Nenhuma demarcação registrada.</p>
        ) : (
          <ul className="space-y-2">
            {itens.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2 rounded border border-border p-2 text-sm">
                <span className="font-medium">{dayjs(d.conteudo.data).format('DD/MM/YYYY')}</span>
                <span className="flex-1">{d.conteudo.cirurgiaPrevista ?? '—'} · {descricaoDemarcado(d.conteudo) || 'sem local'}</span>
                <Badge variant={d.status === 'ASSINADA' ? 'default' : 'outline'}>{d.status === 'ASSINADA' ? 'Assinada' : 'Rascunho'}</Badge>
                <Link className="text-xs hover:underline" to={`/pacientes/${pacienteId}/demarcacoes/${d.id}`}>Abrir</Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
