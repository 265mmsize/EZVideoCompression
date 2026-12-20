import { expect, it } from 'vitest';
import { OperationScope } from '../../src/main/services/OperationScope';

it('drains an admitted save before database close and rejects late dialog results', async () => {
  const scope = new OperationScope();
  let release!: () => void;
  const events: string[] = [];
  const service = scope.guard({
    value: 42,
    read() {
      return this.value;
    },
    async save() {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      events.push('saved');
    },
  });
  expect(service.read()).toBe(42);
  const save = service.save();
  scope.stop();
  expect(() => service.read()).toThrow('종료 중');
  const closed = scope.idle().then(() => events.push('closed'));
  await Promise.resolve();
  expect(events).toEqual([]);
  release();
  await save;
  await closed;
  expect(events).toEqual(['saved', 'closed']);
});

it('a rejected operation cannot keep shutdown pending', async () => {
  const scope = new OperationScope();
  const service = scope.guard({
    async save() {
      throw new Error('disk');
    },
  });
  await expect(service.save()).rejects.toThrow('disk');
  scope.stop();
  await scope.idle();
});
