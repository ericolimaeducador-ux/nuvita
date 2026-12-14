import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avaliar } from './audit-critico.mjs';

const ID = 'GHSA-qmhq-mh7j-xr7c';
const auditMongo = {
  vulnerabilities: {
    mongodb: { severity: 'critical', via: [{ severity: 'critical', title: 'SRV', url: `https://github.com/advisories/${ID}` }, { severity: 'high', title: 'x', url: 'https://github.com/advisories/GHSA-77w5-j825-v4qm' }] },
    mongoose: { severity: 'critical', via: ['mongodb'] },
    multer: { severity: 'high', via: [{ severity: 'high', title: 'dos', url: 'https://github.com/advisories/GHSA-xf7r-hgr6-v32p' }] },
  },
};
const excecao = (over = {}) => ({ excecoes: [{ id: ID, motivo: 'mitigado pela trava de mongodb+srv; correção exige mongoose 9', decididoPor: 'Erico', data: '2026-12-14', validade: '2027-03-31', ...over }] });

test('só a exceção válida (e pacote dependente) -> passa', () => {
  const r = avaliar(auditMongo, excecao(), '2026-12-15');
  assert.equal(r.ok, true);
  assert.match(r.mensagens.join('\n'), /aceito até 2027-03-31/);
});

test('exceção vence no dia seguinte à validade -> falha; no último dia ainda passa', () => {
  assert.equal(avaliar(auditMongo, excecao(), '2027-03-31').ok, true);
  const r = avaliar(auditMongo, excecao(), '2027-04-01');
  assert.equal(r.ok, false);
  assert.match(r.mensagens.join('\n'), /VENCIDA/);
});

test('outro crítico (fora da lista) -> falha, mesmo com a exceção válida', () => {
  const outro = { vulnerabilities: { ...auditMongo.vulnerabilities, lib: { severity: 'critical', via: [{ severity: 'critical', title: 'rce', url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc' }] } } };
  const r = avaliar(outro, excecao(), '2026-12-15');
  assert.equal(r.ok, false);
  assert.match(r.mensagens.join('\n'), /GHSA-AAAA-BBBB-CCCC/);
});

test('sem arquivo de exceções, malformada ou incompleta -> falha; sem crítico nenhum -> passa', () => {
  assert.equal(avaliar(auditMongo, undefined, '2026-12-15').ok, false);
  assert.equal(avaliar(auditMongo, excecao({ decididoPor: '' }), '2026-12-15').ok, false);
  assert.equal(avaliar(auditMongo, excecao({ validade: 'amanha' }), '2026-12-15').ok, false);
  assert.equal(avaliar({ vulnerabilities: { multer: auditMongo.vulnerabilities.multer } }, undefined, '2026-12-15').ok, true);
});

test('crítico sem advisory identificável -> falha (fail-closed)', () => {
  assert.equal(avaliar({ vulnerabilities: { x: { severity: 'critical', via: ['y'] } } }, excecao(), '2026-12-15').ok, false);
});
