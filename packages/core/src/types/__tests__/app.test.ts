import { describe, expectTypeOf, it } from '@vertz/test';
import type { AppConfig, CorsConfig } from '../app';

describe('AppConfig', () => {
  it('has optional apiPrefix, version, cors', () => {
    expectTypeOf<AppConfig>().toHaveProperty('apiPrefix');
    expectTypeOf<AppConfig>().toHaveProperty('version');
    expectTypeOf<AppConfig>().toHaveProperty('cors');
  });
});

describe('CorsConfig', () => {
  it('has optional origins and credentials', () => {
    expectTypeOf<CorsConfig>().toHaveProperty('origins');
    expectTypeOf<CorsConfig>().toHaveProperty('credentials');
  });
});
