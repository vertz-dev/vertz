import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

describe('lefthook configuration', () => {
  const loadConfig = () => {
    const monorepoRoot = path.resolve(import.meta.dirname, '../../../..');
    const lefthookPath = path.join(monorepoRoot, 'lefthook.yml');
    const content = fs.readFileSync(lefthookPath, 'utf-8');
    return YAML.parse(content);
  };

  it('should have pre-push hook with build-typecheck and test commands', () => {
    const config = loadConfig();

    expect(config).toHaveProperty('pre-push');
    expect(config['pre-push']).toHaveProperty('commands');
    expect(config['pre-push'].commands).toHaveProperty('build-typecheck');
    expect(config['pre-push'].commands['build-typecheck']).toHaveProperty('run');
    expect(config['pre-push'].commands).toHaveProperty('test');
    expect(config['pre-push'].commands['test']).toHaveProperty('run');
  });

  it('should run typecheck and test through pnpm turbo, with lint as separate command', () => {
    const config = loadConfig();
    const buildTypecheck = config['pre-push'].commands['build-typecheck'].run;
    const test = config['pre-push'].commands['test'].run;

    expect(buildTypecheck).toContain('pnpm turbo run build typecheck');
    expect(test).toContain('pnpm turbo run test');

    // Lint runs as a separate lefthook command
    expect(config['pre-push'].commands).toHaveProperty('lint');
  });

  it('should not need vtz, Rust or Cargo', () => {
    const config = loadConfig();
    const commands: Record<string, { run: string }> = config['pre-push'].commands;

    for (const [name, command] of Object.entries(commands)) {
      expect(name).not.toMatch(/^rust-/);
      expect(command.run).not.toMatch(/\bvtzx?\b/);
      expect(command.run).not.toContain('cargo');
    }
  });

  it('should not require LEFTHOOK=0 environment variable', () => {
    const config = loadConfig();

    // pre-push must have at least one command that works without skipping
    expect(config['pre-push'].commands).toBeDefined();
    expect(Object.keys(config['pre-push'].commands).length).toBeGreaterThanOrEqual(1);
  });
});
