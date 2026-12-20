using Microsoft.EntityFrameworkCore;
using NextPlayer.Contracts;
using NextPlayer.Domain.Models;
namespace NextPlayer.Infrastructure.Persistence;

public sealed partial class SqlitePlayerRepository(string databasePath) : IPlayerRepository, IBookmarkRepository
{
    private readonly SemaphoreSlim gate = new(1, 1);
    private PlayerDbContext Create() => new(new DbContextOptionsBuilder<PlayerDbContext>()
        .UseSqlite(new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder { DataSource = databasePath, ForeignKeys = true }.ToString()).Options);
    private static string Canonical(string path) => System.IO.Path.GetFullPath(path).ToUpperInvariant();
    public async Task InitializeAsync(CancellationToken cancellationToken)
    {
        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(databasePath))!);
        await using var db = Create();
        await db.Database.MigrateAsync(cancellationToken);
    }
    public async Task<IReadOnlyList<MediaEntry>> LoadPlaylistAsync(CancellationToken cancellationToken)
    {
        await using var db = Create();
        return await db.PlaylistItems.AsNoTracking().Where(x => x.PlaylistId == 1).OrderBy(x => x.Position)
            .Select(x => new MediaEntry(x.MediaFile.Id, x.MediaFile.Path)).ToListAsync(cancellationToken);
    }
    private static async Task<MediaFileRow> GetMediaAsync(PlayerDbContext db, string path, CancellationToken token)
    {
        var canonical = Canonical(path);
        var media = await db.MediaFiles.FirstOrDefaultAsync(x => x.CanonicalPath == canonical, token);
        if (media is not null) return media;
        media = new MediaFileRow { Id = Guid.NewGuid(), CanonicalPath = canonical, Path = System.IO.Path.GetFullPath(path) };
        db.MediaFiles.Add(media);
        await db.SaveChangesAsync(token);
        return media;
    }
    public async Task SavePlaylistAsync(IReadOnlyList<MediaEntry> items, CancellationToken cancellationToken)
    {
        await gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = Create();
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
            if (!await db.Playlists.AnyAsync(x => x.Id == 1, cancellationToken))
            { db.Playlists.Add(new PlaylistRow { Id = 1 }); await db.SaveChangesAsync(cancellationToken); }
            await db.PlaylistItems.Where(x => x.PlaylistId == 1).ExecuteDeleteAsync(cancellationToken);
            var position = 0;
            foreach (var item in items.DistinctBy(x => Canonical(x.Path)))
            {
                cancellationToken.ThrowIfCancellationRequested();
                var media = await GetMediaAsync(db, item.Path, cancellationToken);
                db.PlaylistItems.Add(new PlaylistItemRow { PlaylistId = 1, MediaFileId = media.Id, Position = position++ });
            }
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }
        finally { gate.Release(); }
    }
    public async Task<long> GetPositionAsync(string path, CancellationToken cancellationToken)
    {
        await using var db = Create();
        var canonical = Canonical(path);
        return await (from h in db.PlaybackHistory
                      join m in db.MediaFiles on h.MediaFileId equals m.Id
                      where m.CanonicalPath == canonical
                      select h.PositionMs).FirstOrDefaultAsync(cancellationToken);
    }
    public async Task SavePositionAsync(string path, long milliseconds, CancellationToken cancellationToken)
    {
        if (milliseconds < 0) throw new ArgumentOutOfRangeException(nameof(milliseconds));
        await gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = Create();
            var media = await GetMediaAsync(db, path, cancellationToken);
            var history = await db.PlaybackHistory.FindAsync([media.Id], cancellationToken);
            if (history is null) { history = new PlaybackHistoryRow { MediaFileId = media.Id }; db.PlaybackHistory.Add(history); }
            history.PositionMs = milliseconds; history.UpdatedUtc = DateTime.UtcNow;
            await db.SaveChangesAsync(cancellationToken);
        }
        finally { gate.Release(); }
    }
}
