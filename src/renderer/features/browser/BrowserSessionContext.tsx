import {
  createContext,
  useCallback,
  useContext,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { BrowserSession } from './browserSession';
export const BrowserSessionContext = createContext<BrowserSession | null>(null);
export function useBrowserState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const context = useContext(BrowserSessionContext);
  const [local] = useState(() => new BrowserSession());
  const session = context ?? local;
  const [value, setValue] = useState(() => session.read(key, initial));
  const update = useCallback<Dispatch<SetStateAction<T>>>(
    (next) => {
      setValue((old) => {
        const result = typeof next === 'function' ? (next as (previous: T) => T)(old) : next;
        session.write(key, result);
        return result;
      });
    },
    [session, key],
  );
  return [value, update];
}
