using NextPlayer.Infrastructure.FFmpeg;
using NextPlayer.Infrastructure.Playback;
using Xunit;
namespace NextPlayer.IntegrationTests;
public sealed class MediaInfoTests
{
    [Fact]
    public async Task MultipleAudioTracksChaptersAndNativeSelection()
    {
        var path = Path.Combine(Environment.GetEnvironmentVariable("NEXTPLAYER_MEDIA_DIR")!,"multitrack.mp4");
        await using var process = new ToolProcess(); var inspector = new MediaInspector(process,MediaTools.Locate);
        var info = await inspector.InspectAsync(path,default); Assert.Equal(2,info.Chapters.Count); Assert.Equal("Second",info.Chapters[1].Name); Assert.Equal(5000,info.Chapters[1].StartMs);
        Assert.Equal("h264",info.Video!.Codec); Assert.Equal("yuv420p",info.Video.PixelFormat); Assert.Contains("48000 Hz",info.Details);
        await using var engine = new VlcPlaybackEngine(new TestLog(),audioOnly:true);
        engine.Player.SetAudioFormat("S16N",48000,2); engine.Player.SetAudioCallbacks((_,_,_,_) => {},null,null,null,null);
        await engine.OpenAsync(path,default);
        var until = DateTime.UtcNow.AddSeconds(10); NextPlayer.Domain.Models.PlaybackChoices choices;
        do { await Task.Delay(50); choices = await engine.GetChoicesAsync(default); } while (choices.Audio.Count(x => x.Id >= 0) < 2 && DateTime.UtcNow < until);
        var tracks = choices.Audio.Where(x => x.Id >= 0).ToArray(); Assert.Equal(2,tracks.Length);
        await engine.SelectAudioAsync(tracks[1].Id,default); Assert.Equal(tracks[1].Id,(await engine.GetChoicesAsync(default)).AudioId);
        await engine.SelectAudioAsync(tracks[0].Id,default); Assert.Equal(tracks[0].Id,(await engine.GetChoicesAsync(default)).AudioId);
    }
}
