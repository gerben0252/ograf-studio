import { describe, expect, it } from 'vitest';
import { normalizeHostOrigin, resolveHostBridgeConfig } from './hostBridgeConfig';

const base = {
  inFrame: true,
  search: '?host=1',
  hash: '',
  parentOrigin: null,
  referrer: '',
  selfOrigin: 'http://localhost:5179',
};

describe('host bridge config', () => {
  it('stays inactive outside a frame or without the opt-in flag', () => {
    expect(resolveHostBridgeConfig({ ...base, inFrame: false })).toBeNull();
    expect(resolveHostBridgeConfig({ ...base, search: '' })).toBeNull();
    expect(resolveHostBridgeConfig({ ...base, search: '?host=0' })).toBeNull();
  });

  it('accepts the #host hash flag', () => {
    expect(resolveHostBridgeConfig({ ...base, search: '', hash: '#host' })).toEqual({
      allowedOrigin: 'http://localhost:5179',
    });
  });

  it('pins an explicit hostOrigin and rejects wildcard or non-http origins', () => {
    expect(
      resolveHostBridgeConfig({ ...base, search: '?host=1&hostOrigin=https://app.example.com/x' }),
    ).toEqual({ allowedOrigin: 'https://app.example.com' });
    expect(resolveHostBridgeConfig({ ...base, search: '?host=1&hostOrigin=*' })).toBeNull();
    expect(resolveHostBridgeConfig({ ...base, search: '?host=1&hostOrigin=null' })).toBeNull();
    expect(
      resolveHostBridgeConfig({ ...base, search: '?host=1&hostOrigin=file:///C:/x.html' }),
    ).toBeNull();
  });

  it('infers the parent origin from ancestorOrigins, then referrer, then itself', () => {
    expect(
      resolveHostBridgeConfig({
        ...base,
        parentOrigin: 'http://127.0.0.1:8080',
        referrer: 'http://other.test/',
      }),
    ).toEqual({ allowedOrigin: 'http://127.0.0.1:8080' });
    expect(resolveHostBridgeConfig({ ...base, referrer: 'http://other.test/page' })).toEqual({
      allowedOrigin: 'http://other.test',
    });
    expect(resolveHostBridgeConfig(base)).toEqual({ allowedOrigin: 'http://localhost:5179' });
  });

  it('normalizes origins', () => {
    expect(normalizeHostOrigin('http://localhost:5179/studio/')).toBe('http://localhost:5179');
    expect(normalizeHostOrigin('javascript:alert(1)')).toBeNull();
    expect(normalizeHostOrigin(undefined)).toBeNull();
  });
});
