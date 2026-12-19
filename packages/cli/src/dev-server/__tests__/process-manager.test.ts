import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import type { SpawnFn } from '../process-manager';
import { createProcessManager } from '../process-manager';

function createMockChild() {
  const emitter = new EventEmitter();
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  return {
    emitter,
    stdout,
    stderr,
    child: Object.assign(emitter, {
      stdout,
      stderr,
      pid: 123,
      killed: false,
      kill: vi.fn((signal?: string) => {
        emitter.emit('exit', signal === 'SIGKILL' ? 137 : 0, signal);
        return true;
      }),
    }),
  };
}

describe('createProcessManager', () => {
  it('returns a process manager instance', () => {
    const pm = createProcessManager();
    expect(pm).toBeDefined();
    expect(typeof pm.start).toBe('function');
    expect(typeof pm.stop).toBe('function');
    expect(typeof pm.restart).toBe('function');
    expect(typeof pm.isRunning).toBe('function');
  });

  it('isRunning returns false before start', () => {
    const pm = createProcessManager();
    expect(pm.isRunning()).toBe(false);
  });

  it('isRunning returns true after start', () => {
    const mockChild = createMockChild();
    // Prevent the exit event from setting child to undefined immediately
    mockChild.child.kill = vi.fn(() => true);
    const spawnFn: SpawnFn = vi.fn(() => mockChild.child as never);
    const pm = createProcessManager(spawnFn);

    pm.start('app.ts');
    expect(pm.isRunning()).toBe(true);
    expect(spawnFn).toHaveBeenCalledWith('app.ts', undefined);
  });

  it('isRunning returns false after process exits', () => {
    const mockChild = createMockChild();
    mockChild.child.kill = vi.fn(() => true);
    const spawnFn: SpawnFn = vi.fn(() => mockChild.child as never);
    const pm = createProcessManager(spawnFn);

    pm.start('app.ts');
    expect(pm.isRunning()).toBe(true);

    mockChild.emitter.emit('exit', 0, null);
    expect(pm.isRunning()).toBe(false);
  });

  it('stop terminates the child process with SIGTERM', async () => {
    const mockChild = createMockChild();
    const spawnFn: SpawnFn = vi.fn(() => mockChild.child as never);
    const pm = createProcessManager(spawnFn);

    pm.start('app.ts');
    await pm.stop();

    expect(mockChild.child.kill).toHaveBeenCalledWith('SIGTERM');
    expect(pm.isRunning()).toBe(false);
  });

  it('restart stops then starts the process', async () => {
    const mock1 = createMockChild();
    const mock2 = createMockChild();
    mock2.child.kill = vi.fn(() => true);
    let callCount = 0;
    const spawnFn: SpawnFn = vi.fn(() => {
      callCount++;
      return (callCount === 1 ? mock1.child : mock2.child) as never;
    });
    const pm = createProcessManager(spawnFn);

    pm.start('app.ts');
    await pm.restart('app.ts');

    expect(spawnFn).toHaveBeenCalledTimes(2);
    expect(pm.isRunning()).toBe(true);
  });

  it('onOutput receives stdout data from child', () => {
    const mockChild = createMockChild();
    mockChild.child.kill = vi.fn(() => true);
    const spawnFn: SpawnFn = vi.fn(() => mockChild.child as never);
    const pm = createProcessManager(spawnFn);
    const outputHandler = vi.fn();

    pm.onOutput(outputHandler);
    pm.start('app.ts');

    mockChild.stdout.emit('data', Buffer.from('hello'));
    expect(outputHandler).toHaveBeenCalledWith('hello');
  });

  it('onError receives stderr data from child', () => {
    const mockChild = createMockChild();
    mockChild.child.kill = vi.fn(() => true);
    const spawnFn: SpawnFn = vi.fn(() => mockChild.child as never);
    const pm = createProcessManager(spawnFn);
    const errorHandler = vi.fn();

    pm.onError(errorHandler);
    pm.start('app.ts');

    mockChild.stderr.emit('data', Buffer.from('error!'));
    expect(errorHandler).toHaveBeenCalledWith('error!');
  });

  it('start passes env to spawn function', () => {
    const mockChild = createMockChild();
    mockChild.child.kill = vi.fn(() => true);
    const spawnFn: SpawnFn = vi.fn(() => mockChild.child as never);
    const pm = createProcessManager(spawnFn);

    pm.start('app.ts', { NODE_ENV: 'development' });
    expect(spawnFn).toHaveBeenCalledWith('app.ts', { NODE_ENV: 'development' });
  });

  it('starting when already running stops existing process first', () => {
    const mock1 = createMockChild();
    const mock2 = createMockChild();
    mock2.child.kill = vi.fn(() => true);
    let callCount = 0;
    const spawnFn: SpawnFn = vi.fn(() => {
      callCount++;
      return (callCount === 1 ? mock1.child : mock2.child) as never;
    });
    const pm = createProcessManager(spawnFn);

    pm.start('app.ts');
    pm.start('app.ts');

    expect(mock1.child.kill).toHaveBeenCalledWith('SIGTERM');
    expect(spawnFn).toHaveBeenCalledTimes(2);
    expect(pm.isRunning()).toBe(true);
  });
});
