using NextPlayer.Application.Services;
using NextPlayer.Domain.Models;
using Xunit;
namespace NextPlayer.UnitTests;

public sealed class CoreTests : IDisposable
{
    private readonly string directory = Path.Combine(Path.GetTempPath(), "nextplayer-unit-" + Guid.NewGuid());
    public CoreTests() => Directory.CreateDirectory(directory);
    [Theory]
    [InlineData(0, -1, RepeatMode.None, true, -1)]
    [InlineData(3, 0, RepeatMode.None, true, 1)]
    [InlineData(3, 2, RepeatMode.None, true, -1)]
    [InlineData(3, 2, RepeatMode.All, true, 0)]
    [InlineData(3, 1, RepeatMode.One, true, 1)]
    [InlineData(3, 1, RepeatMode.One, false, 2)]
    public void RepeatAndEndBoundaries(int count, int index, RepeatMode mode, bool automatic, int expected)
        => Assert.Equal(expected, PlaylistService.NextIndex(count, index, mode, automatic));
    [Fact]
    public async Task ImportDeduplicatesWithoutChangingOriginalOrExistingOrder()
    {
        var first = Path.Combine(directory, "한글 & 1.mp4"); var second = Path.Combine(directory, "2.mkv");
        await File.WriteAllTextAsync(first, "source"); await File.WriteAllTextAsync(second, "source2");
        var original = new MediaEntry(Guid.NewGuid(), first);
        var result = await new PlaylistService().ImportAsync([first, second, first, Path.Combine(directory, "missing.mp4")], [original], null, default);
        Assert.Equal([first, second], result.Items.Select(x => x.Path));
        Assert.Equal(original, result.Items[0]); Assert.Single(result.Warnings);
        Assert.Equal("source", await File.ReadAllTextAsync(first));
    }
    [Fact]
    public async Task ImportHonorsCancellation()
    {
        using var cancel = new CancellationTokenSource(); cancel.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new PlaylistService().ImportAsync([directory], [], null, cancel.Token));
    }
    [Theory]
    [InlineData(-1, 1)]
    [InlineData(101, 1)]
    [InlineData(80, 2)]
    public void SettingsRejectInvalidRangesAndFutureVersions(int volume, int version)
        => Assert.Throws<InvalidDataException>(() => PlayerSettings.Validate(new() { Volume = volume, Version = version }));
    [Theory]
    [InlineData(90061.5, "25:01:01")]
    [InlineData(0, "00:00:00")]
    [InlineData(-1, "00:00:00")]
    public void LongDurationDisplayDoesNotWrapAt24Hours(double seconds, string expected)
        => Assert.Equal(expected, MediaTime.FormatSeconds(seconds));
    public void Dispose() => Directory.Delete(directory, true);
}
