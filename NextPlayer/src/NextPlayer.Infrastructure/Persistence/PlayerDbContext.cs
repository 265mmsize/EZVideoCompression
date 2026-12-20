using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
namespace NextPlayer.Infrastructure.Persistence;

public sealed class MediaFileRow
{
    public Guid Id { get; set; }
    public string CanonicalPath { get; set; } = "";
    public string Path { get; set; } = "";
}
public sealed class PlaylistRow { public int Id { get; set; } public string Name { get; set; } = "Default"; }
public sealed class PlaylistItemRow
{
    public long Id { get; set; }
    public int PlaylistId { get; set; }
    public Guid MediaFileId { get; set; }
    public int Position { get; set; }
    public MediaFileRow MediaFile { get; set; } = null!;
}
public sealed class PlaybackHistoryRow
{
    public Guid MediaFileId { get; set; }
    public long PositionMs { get; set; }
    public DateTime UpdatedUtc { get; set; }
}
public sealed class BookmarkRow
{
    public Guid Id { get; set; }
    public Guid MediaFileId { get; set; }
    public long TimeMs { get; set; }
    public string Name { get; set; } = "";
}
public sealed class PlayerDbContext(DbContextOptions<PlayerDbContext> options) : DbContext(options)
{
    public DbSet<MediaFileRow> MediaFiles => Set<MediaFileRow>();
    public DbSet<PlaylistRow> Playlists => Set<PlaylistRow>();
    public DbSet<PlaylistItemRow> PlaylistItems => Set<PlaylistItemRow>();
    public DbSet<PlaybackHistoryRow> PlaybackHistory => Set<PlaybackHistoryRow>();
    public DbSet<BookmarkRow> Bookmarks => Set<BookmarkRow>();
    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<MediaFileRow>().HasKey(x => x.Id);
        model.Entity<MediaFileRow>().Property(x => x.CanonicalPath).HasMaxLength(32768);
        model.Entity<MediaFileRow>().HasIndex(x => x.CanonicalPath).IsUnique();
        model.Entity<PlaylistRow>().HasKey(x => x.Id);
        model.Entity<PlaylistItemRow>().HasKey(x => x.Id);
        model.Entity<PlaylistItemRow>().HasOne(x => x.MediaFile).WithMany().HasForeignKey(x => x.MediaFileId).OnDelete(DeleteBehavior.Cascade);
        model.Entity<PlaylistItemRow>().HasOne<PlaylistRow>().WithMany().HasForeignKey(x => x.PlaylistId).OnDelete(DeleteBehavior.Cascade);
        model.Entity<PlaylistItemRow>().HasIndex(x => new { x.PlaylistId, x.Position }).IsUnique();
        model.Entity<PlaylistItemRow>().HasIndex(x => new { x.PlaylistId, x.MediaFileId }).IsUnique();
        model.Entity<PlaybackHistoryRow>().HasKey(x => x.MediaFileId);
        model.Entity<PlaybackHistoryRow>().HasOne<MediaFileRow>().WithOne().HasForeignKey<PlaybackHistoryRow>(x => x.MediaFileId).OnDelete(DeleteBehavior.Cascade);
        model.Entity<PlaybackHistoryRow>().HasIndex(x => x.UpdatedUtc);
        model.Entity<BookmarkRow>().HasKey(x => x.Id);
        model.Entity<BookmarkRow>().Property(x => x.Name).HasMaxLength(120);
        model.Entity<BookmarkRow>().HasOne<MediaFileRow>().WithMany().HasForeignKey(x => x.MediaFileId).OnDelete(DeleteBehavior.Cascade);
        model.Entity<BookmarkRow>().HasIndex(x => new { x.MediaFileId, x.TimeMs });
    }
}
public sealed class PlayerDbContextFactory : IDesignTimeDbContextFactory<PlayerDbContext>
{
    public PlayerDbContext CreateDbContext(string[] args) => new(new DbContextOptionsBuilder<PlayerDbContext>()
        .UseSqlite("Data Source=nextplayer-design.db").Options);
}
