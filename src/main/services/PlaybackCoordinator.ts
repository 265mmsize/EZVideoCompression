import { AppError } from './AppError';

export interface PlaybackTicket {
  verify(): void;
  commit<T>(operation: (verify: () => void) => Promise<T>): Promise<T>;
}

/** Reserve before network/filesystem waits; serialize only the native open itself. */
export class PlaybackCoordinator {
  private revision = 0;
  private tail: Promise<unknown> = Promise.resolve();

  cancel(): void {
    this.revision++;
  }

  begin(guard: () => void = () => {}): PlaybackTicket {
    const revision = ++this.revision;
    const verify = (): void => {
      guard();
      if (revision !== this.revision)
        throw new AppError('INVALID_STATE', '새 재생 요청 또는 닫기로 이전 요청을 취소했습니다.');
    };
    return {
      verify,
      commit: <T>(operation: (verify: () => void) => Promise<T>): Promise<T> => {
        const result = this.tail.then(async () => {
          verify();
          const value = await operation(verify);
          verify();
          return value;
        });
        this.tail = result.catch(() => undefined);
        return result;
      },
    };
  }
}
