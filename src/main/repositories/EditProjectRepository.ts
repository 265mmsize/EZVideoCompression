/**
 * 영상 편집 프로젝트 저장소. 프로젝트 전체를 JSON 으로 보관한다 (마이그레이션 4).
 */
import type { Db } from '../database/Database';
import type { EditProject, EditProjectSummary } from '../../shared/types/domain';
import { editProjectSchema } from '../../shared/schemas/ipc.schemas';
import { AppError } from '../services/AppError';

interface Row {
  id: string;
  name: string;
  json: string;
  created_at: string;
  updated_at: string;
}

export class EditProjectRepository {
  constructor(private readonly db: Db) {}

  list(
    summarize: (p: EditProject) => { clipCount: number; durationSec: number },
  ): EditProjectSummary[] {
    const rows = this.db
      .prepare(
        'SELECT id, name, json, created_at, updated_at FROM edit_projects ORDER BY updated_at DESC',
      )
      .all() as unknown as Row[];
    return rows.flatMap((r) => {
      let p: EditProject;
      try {
        p = decode(r.json);
      } catch {
        // Keep the original row for recovery; one corrupt document must not hide healthy ones.
        return [
          {
            id: r.id,
            name: r.name,
            clipCount: 0,
            durationSec: 0,
            updatedAt: r.updated_at,
            corrupt: true,
          },
        ];
      }
      const s = summarize(p);
      return [
        {
          id: r.id,
          name: r.name,
          clipCount: s.clipCount,
          durationSec: s.durationSec,
          updatedAt: r.updated_at,
        },
      ];
    });
  }

  get(id: string): EditProject | null {
    const row = this.db.prepare('SELECT json FROM edit_projects WHERE id = ?').get(id) as
      { json: string } | undefined;
    if (!row) return null;
    try {
      return decode(row.json);
    } catch {
      throw new AppError(
        'INVALID_REQUEST',
        '저장된 프로젝트가 손상되었습니다. 원본 레코드는 보존됩니다.',
      );
    }
  }

  insert(p: EditProject): void {
    this.db
      .prepare(
        'INSERT INTO edit_projects (id, name, json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(p.id, p.name, JSON.stringify(p), p.createdAt, p.updatedAt);
  }

  update(p: EditProject): boolean {
    const r = this.db
      .prepare('UPDATE edit_projects SET name = ?, json = ?, updated_at = ? WHERE id = ?')
      .run(p.name, JSON.stringify(p), p.updatedAt, p.id);
    return Number(r.changes) > 0;
  }

  delete(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM edit_projects WHERE id = ?').run(id).changes) > 0;
  }
}

/** 이전 버전에서 저장한 프로젝트에는 없던 필드를 채운다 (추가 트랙: 1.14.0) */
function decode(json: string): EditProject {
  return editProjectSchema.parse(JSON.parse(json) as unknown);
}
