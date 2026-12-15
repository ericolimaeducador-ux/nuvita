import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import { CheckCircle2 } from 'lucide-react';
import { ErroConsulta } from '@/components/ErroConsulta';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { toast } from '@/components/ui/use-toast';
import { apiErrorMessage } from '@/api/client';
import { consultasApi, demarcacoesApi } from '@/api/resources';
import { useAuth } from '@/auth/AuthContext';
import { formatBRL } from '@/utils';
import { Papel, type ItemPendenciaPosAssinatura, type TipoPendenciaPosAssinatura } from '@/types';

// R2b — central de pendências pós-assinatura. A assinatura nunca falha pelo que vem depois dela; o que ficou para
// trás (cobrança, desfecho em lesões/estomas, auditoria) aparece aqui, com a ação que resolve. Sem conteúdo clínico.
// ENFERMEIRO vê tudo da clínica; ADMIN só cobranças (regra da API).

export const ROTULO_PENDENCIA: Record<TipoPendenciaPosAssinatura, string> = {
  COBRANCA: 'Cobrança não gerada',
  DESFECHO_LESOES: 'Desfecho não aplicado nas lesões',
  DESFECHO_ESTOMAS: 'Desfecho não aplicado nos estomas',
  AUDITORIA: 'Registro de auditoria da assinatura',
};

const ROTULO_ACAO: Record<TipoPendenciaPosAssinatura, string> = {
  COBRANCA: 'Gerar cobrança',
  DESFECHO_LESOES: 'Aplicar nas lesões',
  DESFECHO_ESTOMAS: 'Aplicar nos estomas',
  AUDITORIA: 'Registrar auditoria',
};

type ResultadoAcao = { resolvida: boolean; detalhe?: string };

async function executar(item: ItemPendenciaPosAssinatura, acao: TipoPendenciaPosAssinatura): Promise<ResultadoAcao> {
  if (item.tipo === 'DEMARCACAO') {
    const r = await demarcacoesApi.regravarAuditoria(item.id);
    return { resolvida: !r.auditoriaPendente };
  }
  switch (acao) {
    case 'COBRANCA':
      await consultasApi.gerarCobranca(item.id);
      return { resolvida: true };
    case 'DESFECHO_LESOES': {
      const r = await consultasApi.aplicarDesfechoLesoes(item.id);
      return { resolvida: r.desfechoLesoesStatus !== 'PENDENTE_APLICACAO', detalhe: r.conflitos.length ? `${r.conflitos.length} lesão(ões) já encerrada(s) por outra consulta.` : undefined };
    }
    case 'DESFECHO_ESTOMAS': {
      const r = await consultasApi.aplicarDesfechoEstomas(item.id);
      return { resolvida: r.desfechoEstomasStatus !== 'PENDENTE_APLICACAO', detalhe: r.conflitos.length ? `${r.conflitos.length} estoma(s) já encerrado(s) por outra consulta.` : undefined };
    }
    case 'AUDITORIA': {
      const r = await consultasApi.regravarAuditoria(item.id);
      return { resolvida: !r.auditoriaPendente };
    }
  }
}

export function PendenciasPage() {
  const { user } = useAuth();
  const enfermeiro = user?.papel === Papel.ENFERMEIRO;
  const queryClient = useQueryClient();
  const pendenciasQ = useQuery({ queryKey: ['pendencias-pos-assinatura'], queryFn: consultasApi.pendencias });

  const acaoM = useMutation({
    mutationFn: ({ item, acao }: { item: ItemPendenciaPosAssinatura; acao: TipoPendenciaPosAssinatura }) => executar(item, acao),
    onSuccess: (r, { acao }) => {
      if (r.resolvida) toast.success('Pendência resolvida.', r.detalhe ?? ROTULO_PENDENCIA[acao]);
      else toast.error('A pendência continua.', r.detalhe ?? 'Tente novamente em alguns minutos.');
    },
    onError: (e) => toast.error('Não foi possível resolver agora.', apiErrorMessage(e)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['pendencias-pos-assinatura'] }),
  });

  const itens = pendenciasQ.data?.itens ?? [];
  const emAndamento = (item: ItemPendenciaPosAssinatura, acao: TipoPendenciaPosAssinatura) =>
    acaoM.isPending && acaoM.variables?.item.id === item.id && acaoM.variables.acao === acao;

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="Pendências pós-assinatura"
        subtitle={
          enfermeiro
            ? 'O que ficou pendente depois de assinar consultas e demarcações da clínica. A assinatura já vale; aqui você conclui o resto.'
            : 'Cobranças de consultas assinadas que ainda não foram geradas.'
        }
      />
      <Card>
        <CardContent className="p-6">
          {pendenciasQ.isError ? (
            <ErroConsulta erro={pendenciasQ.error} refetch={pendenciasQ.refetch} recurso="as pendências" />
          ) : pendenciasQ.isLoading ? (
            <div className="space-y-3">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
          ) : itens.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-muted-foreground">
              <CheckCircle2 className="h-8 w-8 text-emerald-600" />
              <p>Nenhuma pendência. Tudo o que foi assinado está concluído.</p>
            </div>
          ) : (
            <>
              {pendenciasQ.data?.truncado && (
                <p className="mb-3 text-sm text-amber-700">Mostrando as {itens.length} pendências mais antigas. Resolva estas para ver as demais.</p>
              )}
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Paciente</TableHead>
                    <TableHead>Registro</TableHead>
                    <TableHead>Assinado em</TableHead>
                    <TableHead>Pendência</TableHead>
                    <TableHead className="text-right">Ação</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {itens.map((item) => (
                    <TableRow key={`${item.tipo}-${item.id}`}>
                      <TableCell className="font-medium">{item.pacienteNome ?? 'Paciente não encontrado'}</TableCell>
                      <TableCell>
                        {enfermeiro ? (
                          <Link
                            className="text-primary underline-offset-2 hover:underline"
                            to={item.tipo === 'CONSULTA' ? `/pacientes/${item.pacienteId}/consultas/${item.id}` : `/pacientes/${item.pacienteId}/demarcacoes/${item.id}`}
                          >
                            {item.tipo === 'CONSULTA' ? 'Consulta' : 'Demarcação'}
                          </Link>
                        ) : (
                          'Consulta'
                        )}
                        {enfermeiro && item.souAutor && <span className="ml-2 text-xs text-muted-foreground">(sua)</span>}
                      </TableCell>
                      <TableCell>{item.assinadaEm ? dayjs(item.assinadaEm).format('DD/MM/YYYY HH:mm') : '—'}</TableCell>
                      <TableCell>
                        <ul className="space-y-1 text-sm">
                          {item.pendencias.map((p) => (
                            <li key={p}>
                              {ROTULO_PENDENCIA[p]}
                              {p === 'COBRANCA' && item.valorCobrancaCentavos !== undefined && ` (${formatBRL(item.valorCobrancaCentavos / 100)})`}
                              {p === 'COBRANCA' && !item.acoes.includes('COBRANCA') && (
                                <span className="block text-xs text-muted-foreground">Só o autor da consulta ou o administrador gera.</span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex flex-wrap justify-end gap-2">
                          {item.acoes.map((acao) => (
                            <Button
                              key={acao}
                              size="sm"
                              variant="outline"
                              disabled={acaoM.isPending}
                              onClick={() => acaoM.mutate({ item, acao })}
                            >
                              {emAndamento(item, acao) ? 'Aguarde…' : ROTULO_ACAO[acao]}
                            </Button>
                          ))}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
