#!/usr/bin/env node
// Gate de vulnerabilidades CRÍTICAS das dependências de produção (npm audit --omit=dev --json).
// Falha em qualquer crítico, exceto os GHSA listados em security/audit-excecoes.json e ainda dentro da validade.
// Exceção vencida, malformada ou ausente = o crítico volta a falhar o CI.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const GHSA = /GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}/i;

/** Advisories críticos "raiz" (os que vêm com `url`), seguindo as dependências propagadas (via = nome de pacote). */
export function criticosDoAudit(audit) {
  const vulns = audit?.vulnerabilities ?? {};
  const raizesDe = (nome, visitados = new Set()) => {
    if (visitados.has(nome)) return [];
    visitados.add(nome);
    return (vulns[nome]?.via ?? []).flatMap((via) => {
      if (typeof via === 'string') return raizesDe(via, visitados);
      const id = via?.severity === 'critical' ? GHSA.exec(via.url ?? '')?.[0]?.toUpperCase() : undefined;
      return id ? [{ id, titulo: via.title ?? '' }] : [];
    });
  };
  const raizes = new Map();
  const semRaiz = [];
  for (const [nome, v] of Object.entries(vulns)) {
    if (v?.severity !== 'critical') continue;
    const achadas = raizesDe(nome);
    if (achadas.length === 0) semRaiz.push(nome);
    for (const r of achadas) raizes.set(r.id, r);
  }
  return { raizes: [...raizes.values()], semRaiz };
}

/** @returns {{ ok: boolean, mensagens: string[] }} */
export function avaliar(audit, excecoesArquivo, hoje = new Date().toISOString().slice(0, 10)) {
  const { raizes, semRaiz } = criticosDoAudit(audit);
  const lista = Array.isArray(excecoesArquivo?.excecoes) ? excecoesArquivo.excecoes : [];
  const mensagens = [];
  let ok = true;
  for (const c of raizes) {
    const ex = lista.find((e) => String(e?.id).toUpperCase() === c.id);
    if (!ex) { ok = false; mensagens.push(`FALHA: crítico sem exceção: ${c.id} — ${c.titulo}`); continue; }
    const campos = ['motivo', 'decididoPor', 'data', 'validade'].filter((k) => !ex[k]);
    if (campos.length) { ok = false; mensagens.push(`FALHA: exceção de ${c.id} incompleta (falta: ${campos.join(', ')})`); continue; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ex.validade) || hoje > ex.validade) {
      ok = false;
      mensagens.push(`FALHA: exceção de ${c.id} VENCIDA em ${ex.validade} (decidida por ${ex.decididoPor} em ${ex.data}). Renove ou corrija a dependência.`);
      continue;
    }
    mensagens.push(`aceito até ${ex.validade}: ${c.id} (${ex.motivo}; decidido por ${ex.decididoPor} em ${ex.data})`);
  }
  for (const nome of semRaiz) { ok = false; mensagens.push(`FALHA: pacote crítico sem advisory identificável: ${nome}`); }
  return { ok, mensagens };
}

function main() {
  const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
  const excecoes = JSON.parse(readFileSync(join(raiz, 'security', 'audit-excecoes.json'), 'utf8'));
  let saida;
  try {
    saida = execSync('npm audit --omit=dev --json', { cwd: raiz, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) {
    saida = e.stdout; // npm audit sai com código != 0 quando há vulnerabilidades; o JSON vem no stdout
    if (!saida) { console.error('npm audit falhou sem saída:', e.message); process.exit(2); }
  }
  const r = avaliar(JSON.parse(saida), excecoes);
  for (const m of r.mensagens) console.log(m);
  if (!r.ok) process.exit(1);
  console.log('Auditoria crítica OK (nenhum crítico fora das exceções válidas).');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
