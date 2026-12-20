using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using NextPlayer.Domain.Models;
using NextPlayer.Infrastructure.Persistence;
using NextPlayer.Infrastructure.Playback;
using NextPlayer.Infrastructure.Configuration;
using Xunit;
namespace NextPlayer.IntegrationTests;
public sealed class AdvancedStorageTests : IDisposable
{
    private readonly string directory = Path.Combine(Path.GetTempPath(),"nextplayer-phase2-db-" + Guid.NewGuid());
    public AdvancedStorageTests() => Directory.CreateDirectory(directory);
    [Fact]
    public async Task PhaseOneMigrationUpgradeBookmarksRelinkPreservesIdentityAndHistory()
    {
        var dbPath = Path.Combine(directory,"player.db");
        var options = new DbContextOptionsBuilder<PlayerDbContext>().UseSqlite($"Data Source={dbPath}").Options;
        await using (var db = new PlayerDbContext(options)) await db.GetService<IMigrator>().MigrateAsync("20261115032910_InitialPlayer");
        var repo = new SqlitePlayerRepository(dbPath);
        string old = Path.Combine(directory,"old.mp4"), next = Path.Combine(directory,"new.mp4"); await File.WriteAllTextAsync(next,"fixture");
        await repo.SavePlaylistAsync([new(Guid.NewGuid(),old)],default); await repo.SavePositionAsync(old,90000123,default);
        await repo.InitializeAsync(default);
        var bookmark = await repo.AddBookmarkAsync(old,1234,"first",default);
        await repo.RenameBookmarkAsync(bookmark.Id,"renamed",default);
        await repo.RelinkAsync(old,next,default);
        var fresh = new SqlitePlayerRepository(dbPath);
        var restored = Assert.Single(await fresh.ListBookmarksAsync(next,default));
        Assert.Equal(bookmark.MediaFileId,restored.MediaFileId); Assert.Equal(bookmark.Id,restored.Id); Assert.Equal("renamed",restored.Name);
        Assert.Equal(90000123,await fresh.GetPositionAsync(next,default)); Assert.Equal(next,Assert.Single(await fresh.LoadPlaylistAsync(default)).Path);
        await Assert.ThrowsAsync<FileNotFoundException>(() => fresh.RelinkAsync(next,old,default));
        var conflict = Path.Combine(directory,"other.mp4"); await File.WriteAllTextAsync(conflict,"other"); await fresh.SavePositionAsync(conflict,100,default);
        await Assert.ThrowsAsync<InvalidOperationException>(() => fresh.RelinkAsync(next,conflict,default));
        Assert.Equal(bookmark.Id,Assert.Single(await fresh.ListBookmarksAsync(next,default)).Id);
        await fresh.DeleteBookmarkAsync(bookmark.Id,default); Assert.Empty(await fresh.ListBookmarksAsync(next,default));
    }
    [Fact]
    public async Task SubtitleEncodingNormalizationAndPresetsRoundTripProtectOriginal()
    {
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        await using var reader = new SubtitleReader(Path.Combine(directory,"cache"),new TestLog());
        foreach (var encoding in new Encoding[] {new UTF8Encoding(true),new UnicodeEncoding(false,true),new UnicodeEncoding(true,true),Encoding.GetEncoding(949)})
        {
            var path = Path.Combine(directory,"영상." + encoding.CodePage + ".srt");
            await File.WriteAllTextAsync(path,"1\n00:00:00,000 --> 00:00:01,000\n안녕",encoding);
            var before = await File.ReadAllBytesAsync(path); var document = await reader.ReadAsync(path,default);
            Assert.Equal("안녕",Assert.Single(document.Cues).Text); Assert.NotEqual(path,document.PlaybackPath);
            Assert.Equal(before,await File.ReadAllBytesAsync(path)); Assert.Contains("안녕",await File.ReadAllTextAsync(document.PlaybackPath!));
        }
        Assert.Equal(4,reader.FindFor(Path.Combine(directory,"영상.mp4")).Count);
        var store = new JsonSettingsStore(Path.Combine(directory,"settings.json"),new TestLog());
        await store.SaveAsync(new() { RatePresets = [0.1,0.7,4], SeekStepSeconds = 3, AlwaysOnTop = true, PlaylistVisible = false },default);
        var restored = await store.LoadAsync(default); Assert.Equal(new double[] {0.1,0.7,4},restored.RatePresets);
        Assert.Equal(3,restored.SeekStepSeconds); Assert.True(restored.AlwaysOnTop); Assert.False(restored.PlaylistVisible);
        await File.WriteAllTextAsync(Path.Combine(directory,"settings.json"),"{\"Version\":1,\"Volume\":37}");
        var legacy = await store.LoadAsync(default); Assert.Equal(5,legacy.SeekStepSeconds); Assert.True(legacy.PlaylistVisible); Assert.False(legacy.AlwaysOnTop); Assert.Equal(37,legacy.Volume);
    }
    public void Dispose() { Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools(); Directory.Delete(directory,true); }
}
