import 'reflect-metadata';
import { readFileSync } from 'fs';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { UpdatePacienteDto } from '../../modules/pacientes/application/dto/update-paciente.dto';
import { UpdateProdutoDto } from '../../modules/produtos/application/dto/update-produto.dto';
import { UpdateAvaliacaoIUDto } from '../../modules/avaliacao-iu/application/dto/update-avaliacao-iu.dto';
import { UpdateCaptacaoDto } from '../../modules/captacao/application/dto/update-captacao.dto';
import { UpdateConsultaDto } from '../../modules/consultas/application/dto/consulta.dto';
import { ModulosAvaliacaoRegistry } from '../../modules/consultas/domain/modulos-avaliacao.registry';
import { AreaModuloAvaliacao, VALIDADORES_MODULO } from '../../../../../packages/shared/src/consulta';

/**
 * Guard for the mongoose prototype-pollution advisories (GHSA-664h-wqgq-64gw and siblings): a client must never get a
 * `__proto__` path into an update. Bodies reach the repositories' `$set` only through DTOs validated by the global pipe
 * (same options as main.ts); the only free-form object (`avaliacao.modulos[].dados`) goes through the module registry.
 */
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const corpo = (json: string) => JSON.parse(json) as Record<string, unknown>; // like express.json(): "__proto__" becomes an OWN key

async function resultado(metatype: new () => object, json: string): Promise<'recusado' | Record<string, unknown>> {
  try {
    return (await pipe.transform(corpo(json), { type: 'body', metatype })) as Record<string, unknown>;
  } catch (e) {
    expect(e).toBeInstanceOf(BadRequestException);
    return 'recusado';
  }
}

function semProto(valor: unknown): void {
  // Either the key was dropped or the whole body was refused; it must never survive to the repository.
  const visitar = (v: unknown): void => {
    if (typeof v !== 'object' || v === null) return;
    expect(Object.prototype.hasOwnProperty.call(v, '__proto__')).toBe(false);
    for (const k of Object.keys(v)) {
      expect(k.split('.')).not.toContain('__proto__');
      visitar((v as Record<string, unknown>)[k]);
    }
  };
  visitar(valor);
}

afterEach(() => {
  expect(({} as Record<string, unknown>).x).toBeUndefined();
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

describe('mongoose version', () => {
  it('is at least 8.24.7 (first 8.x release fixing GHSA-664h-wqgq-64gw, GHSA-gg4r-jv3p-qx3c, GHSA-pcrw-h46h-c93h)', () => {
    const versao = (JSON.parse(readFileSync(require.resolve('mongoose/package.json'), 'utf8')) as { version: string }).version;
    const [maior, menor, patch] = versao.split('.').map(Number);
    expect(maior).toBe(8);
    expect(menor * 1000 + patch).toBeGreaterThanOrEqual(24 * 1000 + 7);
  });
});

describe.each([
  ['UpdatePacienteDto', UpdatePacienteDto],
  ['UpdateProdutoDto', UpdateProdutoDto],
  ['UpdateAvaliacaoIUDto', UpdateAvaliacaoIUDto],
  ['UpdateCaptacaoDto', UpdateCaptacaoDto],
  ['UpdateConsultaDto', UpdateConsultaDto],
] as Array<[string, new () => object]>)('global ValidationPipe — %s', (_nome, dto) => {
  it('refuses a dotted "__proto__.x" key (400)', async () => {
    expect(await resultado(dto, '{"__proto__.x": 1}')).toBe('recusado');
  });

  it('never lets an own "__proto__" key through', async () => {
    const r = await resultado(dto, '{"__proto__": {"x": 1, "polluted": true}}');
    if (r !== 'recusado') semProto(r);
  });
});

describe('consultation — free-form avaliacao.modulos[].dados', () => {
  const registry = new ModulosAvaliacaoRegistry(
    (Object.entries(VALIDADORES_MODULO) as Array<[AreaModuloAvaliacao, (d: unknown) => string[]]>).map(([area, validar]) => ({ area, validar })),
  );
  const areas = Object.keys(VALIDADORES_MODULO) as AreaModuloAvaliacao[];

  it('has registered modules to check', () => {
    expect(areas.length).toBeGreaterThan(0);
  });

  it.each(areas)('%s: refuses dados with a dotted "__proto__.x" key', async (area) => {
    await expect(registry.validar([{ area, dados: corpo('{"__proto__.x": 1}') }])).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each(areas)('%s: refuses dados with an own "__proto__" key', async (area) => {
    await expect(registry.validar([{ area, dados: corpo('{"__proto__": {"polluted": true}}') }])).rejects.toBeInstanceOf(BadRequestException);
  });

  it('the pipe passes dados through, so the registry is the barrier (no __proto__ reaches $set)', async () => {
    const r = await resultado(
      UpdateConsultaDto,
      '{"versao": 1, "avaliacao": {"modulos": [{"area": "IU", "dados": {"__proto__": {"polluted": true}, "a.__proto__.x": 1}}]}}',
    );
    if (r === 'recusado') return;
    const modulos = ((r as { avaliacao?: { modulos?: Array<{ area: AreaModuloAvaliacao; dados: Record<string, unknown> }> } }).avaliacao?.modulos) ?? [];
    await expect(registry.validar(modulos)).rejects.toBeInstanceOf(BadRequestException);
  });
});
