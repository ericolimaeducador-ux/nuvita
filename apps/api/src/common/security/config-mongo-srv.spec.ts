import { MSG_SRV_DRIVER_VULNERAVEL, driverMongodbCorrigido, validarConexaoMongo } from './config-validation';
import { versaoDriverMongodb } from './config.service';

const SRV = 'mongodb+srv://usuario:SenhaSecreta@cluster0.exemplo.mongodb.net/nuvita';
const PADRAO = 'mongodb://h1:27017,h2:27017/nuvita?replicaSet=rs0';

describe('GHSA-qmhq-mh7j-xr7c — trava de mongodb+srv:// com driver vulnerável', () => {
  it('srv + driver antigo -> recusa com a mensagem clara', () => {
    expect(validarConexaoMongo(SRV, '6.20.0')).toEqual([MSG_SRV_DRIVER_VULNERAVEL]);
    expect(validarConexaoMongo(SRV, '7.7.9')).toEqual([MSG_SRV_DRIVER_VULNERAVEL]);
    expect(MSG_SRV_DRIVER_VULNERAVEL).toBe(
      'Conexão mongodb+srv:// bloqueada: driver vulnerável a GHSA-qmhq-mh7j-xr7c. Use a string de conexão padrão (mongodb:// com lista de hosts) ou atualize o driver para 7.8.0+.',
    );
  });

  it('mongodb:// com lista de hosts -> sobe, qualquer driver', () => {
    expect(validarConexaoMongo(PADRAO, '6.20.0')).toEqual([]);
    expect(validarConexaoMongo('mongodb://localhost:27017/nuvita', undefined)).toEqual([]);
  });

  it('srv + driver >= 7.8.0 (simulado) -> sobe', () => {
    for (const v of ['7.8.0', '7.9.1', '8.0.0', '7.10.0-dev.20261204.sha.26c83844']) expect(validarConexaoMongo(SRV, v)).toEqual([]);
  });

  it('versão ilegível ou ausente é tratada como vulnerável (fail-closed); detecta SRV sem diferenciar caixa', () => {
    expect(driverMongodbCorrigido(undefined)).toBe(false);
    expect(driverMongodbCorrigido('abc')).toBe(false);
    expect(validarConexaoMongo(SRV, undefined)).toHaveLength(1);
    expect(validarConexaoMongo('MongoDB+SRV://x', '6.20.0')).toHaveLength(1);
  });

  it('a mensagem nunca contém a URI, usuário ou senha', () => {
    const [msg] = validarConexaoMongo(SRV, '6.20.0');
    expect(msg).not.toMatch(/SenhaSecreta|usuario|cluster0/);
  });

  it('lê a versão do driver que o mongoose realmente carrega (hoje 6.x, abaixo de 7.8.0)', () => {
    const v = versaoDriverMongodb();
    expect(v).toMatch(/^\d+\.\d+\.\d+/);
    expect(driverMongodbCorrigido(v)).toBe(false);
  });
});
