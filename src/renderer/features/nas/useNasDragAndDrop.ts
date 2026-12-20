import { useRef, type DragEvent, type HTMLAttributes } from 'react';
import { nasDragOperation, type NasDragSelection } from './nasDragModel';
import type { NasFileOperation } from '../../../shared/nas';

const mime = 'application/x-videoslim-nas-selection';
export type NasDropProps = Pick<
  HTMLAttributes<HTMLElement>,
  'onDragOver' | 'onDragEnter' | 'onDragLeave' | 'onDrop'
> & {
  'data-drop-active'?: boolean;
};

/** Only this live renderer's drag session can authorize a drop; external file/path payloads are ignored. */
export function useNasDragAndDrop(
  id: string,
  disabled: boolean,
  commit: (request: NasFileOperation) => void,
) {
  const session = useRef<{ token: string; selection: NasDragSelection } | null>(null);
  const hover = useRef<HTMLElement | null>(null);
  const highlight = (element: HTMLElement | null): void => {
    if (hover.current === element) return;
    hover.current?.removeAttribute('data-drop-active');
    hover.current = element;
    element?.setAttribute('data-drop-active', 'true');
  };
  const end = (): void => {
    session.current = null;
    highlight(null);
  };
  const begin = (event: DragEvent<HTMLElement>, paths: string[]): void => {
    if (disabled) {
      event.preventDefault();
      return;
    }
    const token = crypto.randomUUID();
    session.current = { token, selection: { id, paths: [...paths] } };
    event.dataTransfer.setData(mime, token);
    event.dataTransfer.effectAllowed = 'copyMove';
  };
  const target = (parent: string): NasDropProps => {
    const operation = (event: DragEvent<HTMLElement>) =>
      !disabled && session.current && event.dataTransfer.types.includes(mime)
        ? nasDragOperation(session.current.selection, id, parent, event.ctrlKey)
        : null;
    const over = (event: DragEvent<HTMLElement>): void => {
      event.stopPropagation();
      const request = operation(event);
      event.dataTransfer.dropEffect = request?.type ?? 'none';
      if (!request) {
        highlight(null);
        return;
      }
      event.preventDefault();
      highlight(event.currentTarget);
    };
    return {
      onDragEnter: over,
      onDragOver: over,
      onDragLeave: (event) => {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return;
        if (hover.current === event.currentTarget) highlight(null);
      },
      onDrop: (event) => {
        event.preventDefault();
        event.stopPropagation();
        const request = operation(event);
        const trusted = event.dataTransfer.getData(mime) === session.current?.token;
        end();
        if (trusted && request) commit(request);
      },
    };
  };
  return { begin, end, target };
}
