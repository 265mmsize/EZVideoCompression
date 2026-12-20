import { useEffect, type ReactNode } from 'react';
import { call } from '../../api';
import { getDsp, subscribeDsp } from './dspSettings';
import { errorText, notify } from '../../stores/appStore';
/** Serialize changes; coalesce slider events and never let an older request win. */
export function NativeDspRuntime(): ReactNode {
  useEffect(() => {
    const lifecycle = { active: true };
    const isActive = (): boolean => lifecycle.active;
    let running = false,
      dirty = true;
    const flush = async (): Promise<void> => {
      if (running || !isActive()) return;
      running = true;
      try {
        while (dirty && isActive()) {
          dirty = false;
          try {
            await call('player:dsp', getDsp());
          } catch (reason) {
            if (isActive()) notify('error', errorText(reason));
          }
        }
      } finally {
        running = false;
      }
    };
    void flush();
    const unsubscribe = subscribeDsp(() => {
      dirty = true;
      void flush();
    });
    return () => {
      lifecycle.active = false;
      unsubscribe();
    };
  }, []);
  return null;
}
