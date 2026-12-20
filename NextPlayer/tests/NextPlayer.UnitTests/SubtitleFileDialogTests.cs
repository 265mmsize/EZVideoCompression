using NextPlayer.Desktop.Services;
using Xunit;

namespace NextPlayer.UnitTests;

public sealed class SubtitleFileDialogTests
{
    [Theory]
    [InlineData(@"C:\영상 모음\영화.mp4", @"C:\영상 모음")]
    [InlineData(@"\\nas\video\영화\sample.mkv", @"\\nas\video\영화")]
    [InlineData(@"\\192.168.1.200\video\movie\sample.mp4", @"\\192.168.1.200\video\movie")]
    [InlineData(null, "")]
    [InlineData("relative.mp4", "")]
    public void OpensAtCurrentMediaDirectoryWithoutNetworkLookup(string? media, string expected)
    {
        var dialog = SubtitleFileDialog.Create(media);
        Assert.Equal(expected,dialog.InitialDirectory);
        Assert.True(dialog.RestoreDirectory);
        Assert.True(dialog.CheckFileExists);
        Assert.False(dialog.Multiselect);
        Assert.Contains("*.smi",dialog.Filter);
    }
}
