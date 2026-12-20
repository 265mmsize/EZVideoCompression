import { useCallback, useEffect, useState } from 'react';
import { call } from '../../api';
import { nasErrorText } from '../nas/explorerModel';
import {
  useDualSubtitleLayout,
  translationLanguages,
  type TranslationLanguage,
} from './dualSubtitleLayout';

export interface TranslationStatus {
  enabled: boolean;
  configured: boolean;
  region: string;
}
const changedEvent = 'videoslim-translator-settings';
const cache = new Map<string, string>();
export function notifyTranslatorSettingsChanged(): void {
  cache.clear();
  window.dispatchEvent(new Event(changedEvent));
}
function sourceLanguage(value: string | undefined): TranslationLanguage | undefined {
  const language = value?.toLowerCase();
  const aliases: Record<string, TranslationLanguage> = {
    kor: 'ko',
    eng: 'en',
    jpn: 'ja',
    'zh-cn': 'zh-Hans',
    'zh-tw': 'zh-Hant',
    'zh-hans': 'zh-Hans',
    'zh-hant': 'zh-Hant',
    fra: 'fr',
    fre: 'fr',
    deu: 'de',
    ger: 'de',
    spa: 'es',
    tha: 'th',
    vie: 'vi',
  };
  return language
    ? (aliases[language] ??
        translationLanguages.find(([code]) => code.toLowerCase() === language)?.[0])
    : undefined;
}
export function useDualSubtitles({
  itemId,
  currentCue,
  nextCues = [],
  originalLanguage,
  active = true,
}: {
  itemId: string | null;
  currentCue: string;
  nextCues?: string[];
  originalLanguage?: string;
  active?: boolean;
}) {
  const layout = useDualSubtitleLayout();
  const [status, setStatus] = useState<TranslationStatus | null>(null),
    [serviceError, setServiceError] = useState('');
  const [serviceRevision, setServiceRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; text: string; error: string }>({
    key: '',
    text: '',
    error: '',
  });
  useEffect(() => {
    let alive = true;
    const refresh = (): void => {
      void call('translator:status')
        .then((value) => {
          if (alive) {
            setStatus(value);
            setServiceError('');
          }
        })
        .catch((reason: unknown) => {
          if (alive) setServiceError(nasErrorText(reason));
        });
    };
    const changed = (): void => {
      cache.clear();
      setResult({ key: '', text: '', error: '' });
      setServiceRevision((old) => old + 1);
      refresh();
    };
    refresh();
    window.addEventListener(changedEvent, changed);
    return () => {
      alive = false;
      window.removeEventListener(changedEvent, changed);
    };
  }, []);
  const from = sourceLanguage(originalLanguage);
  const enabled =
    active &&
    layout.enabled &&
    layout.showTranslation &&
    !!itemId &&
    !!currentCue.trim() &&
    !!status?.enabled &&
    status.configured;
  const requestKey = JSON.stringify([
    itemId,
    from ?? 'auto',
    layout.to,
    currentCue,
    enabled,
    serviceRevision,
  ]);
  const prefetchKey = JSON.stringify(
    [...new Set([currentCue, ...nextCues])]
      .filter((text) => !!text.trim() && text.length <= 4000)
      .slice(0, 4),
  );
  useEffect(() => {
    if (!enabled || !itemId) return;
    let alive = true;
    const timer = setTimeout(() => {
      if (currentCue.length > 4000) {
        if (alive)
          setResult({ key: requestKey, text: '', error: '한 자막이 너무 길어 원문을 표시합니다.' });
        return;
      }
      const values = JSON.parse(prefetchKey) as string[];
      const cacheKey = (text: string): string =>
        JSON.stringify([itemId, from ?? 'auto', layout.to, text]);
      const existing = cache.get(cacheKey(currentCue));
      if (existing !== undefined) setResult({ key: requestKey, text: existing, error: '' });
      const missing = values.filter((text) => !cache.has(cacheKey(text)));
      if (!missing.length) return;
      void call('translator:translate', {
        itemId,
        texts: missing,
        to: layout.to,
        ...(from ? { from } : {}),
      })
        .then((value) => {
          if (value.texts.length !== missing.length) throw Error('번역 응답 개수가 맞지 않습니다.');
          for (let index = 0; index < missing.length; index++) {
            const source = missing[index],
              translated = value.texts[index];
            if (source !== undefined && translated !== undefined)
              cache.set(cacheKey(source), translated);
          }
          while (cache.size > 3000) {
            const first = cache.keys().next().value;
            if (first === undefined) break;
            cache.delete(first);
          }
          if (alive)
            setResult({ key: requestKey, text: cache.get(cacheKey(currentCue)) ?? '', error: '' });
        })
        .catch((reason: unknown) => {
          if (alive)
            setResult({ key: requestKey, text: existing ?? '', error: nasErrorText(reason) });
        });
    }, 100);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [enabled, itemId, from, layout.to, currentCue, prefetchKey, requestKey]);
  const translated = enabled && result.key === requestKey ? result.text : '';
  const settingsChanged = useCallback((value: TranslationStatus): void => {
    setStatus(value);
    notifyTranslatorSettingsChanged();
  }, []);
  return {
    layout,
    status,
    serviceError,
    translated,
    pending: enabled && result.key !== requestKey,
    error: result.key === requestKey ? result.error : '',
    showOriginal: layout.showOriginal || !translated,
    settingsChanged,
  };
}
