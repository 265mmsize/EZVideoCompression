using Microsoft.EntityFrameworkCore;
using NextPlayer.Contracts;
using NextPlayer.Domain.Models;
using NextPlayer.Infrastructure.Configuration;
using NextPlayer.Infrastructure.Persistence;
using Xunit;
namespace NextPlayer.IntegrationTests;

public sealed class TestLog : IAppLog
{
    public void Info(string message) { }
    public void Error(Exception exception, string message) => System.Diagnostics.Debug.WriteLine($"{message}: {exception}");
}
public sealed class StorageTests : IDisposable
{
    private readonly string directory = Path.Combine(Path.GetTempPath(), "nextplayer-db-" + Guid.NewGuid());
    public StorageTests() => Directory.CreateDirectory(directory);
    [Fact]
    public async Task MigrationsPlaylistOrderAndPositionsPersistAcrossInstances()
    {
        var path = Path.Combine(directory, "player.db"); var repo = new SqlitePlayerRepository(path);
        await repo.InitializeAsync(default); await repo.InitializeAsync(default);
        MediaEntry[] entries = [new(Guid.NewGuid(), Path.Combine(directory, "first.mp4")), new(Guid.NewGuid(), Path.Combine(directory, "한글.mkv"))];
        await repo.SavePlaylistAsync(entries, default);
        await repo.SavePositionAsync(entries[0].Path, 123456789, default);
        var fresh = new SqlitePlayerRepository(path);
        Assert.Equal(entries.Select(x => x.Path), (await fresh.LoadPlaylistAsync(default)).Select(x => x.Path));
        Assert.Equal(123456789, await fresh.GetPositionAsync(entries[0].Path, default));
        await fresh.SavePlaylistAsync([entries[1]], default);
        Assert.Single(await fresh.LoadPlaylistAsync(default));
        Assert.Equal(123456789, await fresh.GetPositionAsync(entries[0].Path, default));
        await using var db = new PlayerDbContext(new DbContextOptionsBuilder<PlayerDbContext>().UseSqlite($"Data Source={path}").Options);
        Assert.NotEmpty(await db.Database.GetAppliedMigrationsAsync());
    }
    [Fact]
    public async Task SettingsRoundtripValidationCancellationAndCorruptionAreExplicit()
    {
        var path = Path.Combine(directory, "settings.json"); var store = new JsonSettingsStore(path, new TestLog());
        Assert.Equal(80, (await store.LoadAsync(default)).Volume);
        await store.SaveAsync(new() { Volume = 37, Muted = true, DarkTheme = false, Repeat = RepeatMode.All }, default);
        var restored = await new JsonSettingsStore(path, new TestLog()).LoadAsync(default);
        Assert.Equal(37, restored.Volume); Assert.True(restored.Muted); Assert.False(restored.DarkTheme); Assert.Equal(RepeatMode.All, restored.Repeat);
        using var cancelled = new CancellationTokenSource(); cancelled.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => store.SaveAsync(new() { Volume = 10 }, cancelled.Token));
        Assert.Equal(37, (await store.LoadAsync(default)).Volume);
        await File.WriteAllTextAsync(path, "broken");
        await Assert.ThrowsAsync<InvalidDataException>(() => store.LoadAsync(default));
        Assert.Equal("broken", await File.ReadAllTextAsync(path));
        await store.SaveAsync(new(), default);
        var backup = Assert.Single(Directory.GetFiles(directory, "*.invalid-*.json"));
        Assert.Equal("broken", await File.ReadAllTextAsync(backup));
        Assert.Empty(Directory.GetFiles(directory, "*.tmp"));
    }
    public void Dispose() { Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools(); Directory.Delete(directory, true); }
}
