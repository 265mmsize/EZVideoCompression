import { AppError } from './AppError';

/** Tracks service work, not OS dialogs. Late dialog results cannot enter a stopped service. */
export class OperationScope {
  private closing = false;
  private readonly pending = new Set<Promise<unknown>>();

  stop(): void {
    this.closing = true;
  }

  async idle(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  guard<T extends object>(service: T): T {
    const methods = new Map<PropertyKey, unknown>();
    return new Proxy(service, {
      get: (target, key) => {
        const value: unknown = Reflect.get(target, key);
        if (typeof value !== 'function') return value;
        if (!methods.has(key))
          methods.set(key, (...args: unknown[]) => {
            if (this.closing) throw new AppError('INVALID_STATE', '앱이 종료 중입니다.');
            const result: unknown = Reflect.apply(value, target, args);
            if (result instanceof Promise) {
              this.pending.add(result);
              void result.then(
                () => this.pending.delete(result),
                () => this.pending.delete(result),
              );
            }
            return result;
          });
        return methods.get(key);
      },
    });
  }
}
