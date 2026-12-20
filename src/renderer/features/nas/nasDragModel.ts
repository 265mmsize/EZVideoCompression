import { validNasManagedPath, type NasFileOperation } from '../../../shared/nas';

export interface NasDragSelection {
  id: string;
  paths: string[];
}

export function nasDragOperation(
  selection: NasDragSelection,
  destinationId: string,
  parent: string,
  copy: boolean,
): Extract<NasFileOperation, { type: 'copy' | 'move' }> | null {
  if (
    !selection.id ||
    !destinationId ||
    !selection.paths.length ||
    selection.paths.length > 200 ||
    !validNasManagedPath(parent) ||
    selection.paths.some((p) => !validNasManagedPath(p, false))
  )
    return null;
  const target = parent.toLowerCase();
  if (
    selection.id === destinationId &&
    selection.paths.some((value) => {
      const source = value.toLowerCase();
      const sourceParent = source.includes('\\') ? source.slice(0, source.lastIndexOf('\\')) : '';
      return target === source || target.startsWith(source + '\\') || sourceParent === target;
    })
  )
    return null;
  return {
    type: copy ? 'copy' : 'move',
    id: selection.id,
    paths: [...selection.paths],
    destinationId,
    parent,
  };
}
