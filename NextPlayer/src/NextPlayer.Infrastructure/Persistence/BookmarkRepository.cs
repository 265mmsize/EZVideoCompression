using Microsoft.EntityFrameworkCore;
using NextPlayer.Domain.Models;
namespace NextPlayer.Infrastructure.Persistence;

public sealed partial class SqlitePlayerRepository
{
    private static string ValidName(string name) => string.IsNullOrWhiteSpace(name) || name.Trim().Length > 120
        ? throw new ArgumentException("북마크 이름은 1~120자입니다.") : name.Trim();
    public async Task<IReadOnlyList<Bookmark>> ListBookmarksAsync(string path, CancellationToken token)
    {
        var canonical = Canonical(path);
        await using var db = Create();
        return await (from b in db.Bookmarks join m in db.MediaFiles on b.MediaFileId equals m.Id
            where m.CanonicalPath == canonical orderby b.TimeMs, b.Name
            select new Bookmark(b.Id, b.MediaFileId, b.TimeMs, b.Name)).ToListAsync(token);
    }
    public async Task<Bookmark> AddBookmarkAsync(string path, long timeMs, string name, CancellationToken token)
    {
        name = ValidName(name); if (timeMs < 0) throw new ArgumentOutOfRangeException(nameof(timeMs));
        await gate.WaitAsync(token);
        try
        {
            await using var db = Create(); var media = await GetMediaAsync(db, path, token);
            var row = new BookmarkRow { Id = Guid.NewGuid(), MediaFileId = media.Id, TimeMs = timeMs, Name = name };
            db.Bookmarks.Add(row); await db.SaveChangesAsync(token);
            return new(row.Id, row.MediaFileId, row.TimeMs, row.Name);
        }
        finally { gate.Release(); }
    }
    public async Task RenameBookmarkAsync(Guid id, string name, CancellationToken token)
    {
        name = ValidName(name); await gate.WaitAsync(token);
        try
        {
            await using var db = Create(); var row = await db.Bookmarks.FindAsync([id], token) ?? throw new KeyNotFoundException("북마크가 없습니다.");
            row.Name = name; await db.SaveChangesAsync(token);
        }
        finally { gate.Release(); }
    }
    public async Task DeleteBookmarkAsync(Guid id, CancellationToken token)
    {
        await gate.WaitAsync(token);
        try { await using var db = Create(); await db.Bookmarks.Where(x => x.Id == id).ExecuteDeleteAsync(token); }
        finally { gate.Release(); }
    }
    public async Task RelinkAsync(string oldPath, string newPath, CancellationToken token)
    {
        if (!File.Exists(newPath)) throw new FileNotFoundException("새 원본 파일이 없습니다.", newPath);
        await gate.WaitAsync(token);
        try
        {
            await using var db = Create(); var old = Canonical(oldPath); var next = Canonical(newPath);
            var media = await db.MediaFiles.FirstOrDefaultAsync(x => x.CanonicalPath == old, token) ?? throw new KeyNotFoundException("원본 기록이 없습니다.");
            if (await db.MediaFiles.AnyAsync(x => x.CanonicalPath == next && x.Id != media.Id, token)) throw new InvalidOperationException("새 경로는 다른 미디어 기록에 연결되어 있습니다.");
            media.Path = Path.GetFullPath(newPath); media.CanonicalPath = next;
            await db.SaveChangesAsync(token); // FK identity, bookmarks and history stay attached.
        }
        finally { gate.Release(); }
    }
}
