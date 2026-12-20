using System.Collections.Concurrent;
using NextPlayer.Contracts;
using NextPlayer.Domain.Models;
using NextPlayer.Infrastructure.Playback;
using Xunit;
namespace NextPlayer.IntegrationTests;
public sealed class MkvPreparseTests
{
    private sealed class RecordingLog : IAppLog
    {
        public readonly ConcurrentQueue<string> Messages = new();
        public void Info(string message) => Messages.Enqueue(message);
        public void Error(Exception e,string message) => Messages.Enqueue(message+": "+e.Message);
    }
    [Fact]
    public async Task TightPreparseBudgetDoesNotRejectPlayableMkvAndRefreshesTracksAfterPlayback()
    {
        var log = new RecordingLog();
        await using var player = new VlcPlaybackEngine(log,audioOnly:true,preparseTimeoutMs:1);
        PlaybackSnapshot? last = null; player.Changed += (_,state) => Volatile.Write(ref last,state);
        player.Player.SetAudioFormat("S16N",48000,2); player.Player.SetAudioCallbacks((_,_,_,_) => {},null,null,null,null);
        var input = Path.Combine(Environment.GetEnvironmentVariable("NEXTPLAYER_MEDIA_DIR")!,"sample.mkv");
        await player.OpenAsync(input,default);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(12));
        while (Volatile.Read(ref last) is not { State:PlaybackState.Playing, AudioTrackCount:>0, VideoTrackCount:>0, DecodedAudio:>0 }) await Task.Delay(50,timeout.Token);
        Assert.Contains(log.Messages,x => x.Contains("status=Timeout"));
        Assert.Contains(log.Messages,x => x.Contains("attempting actual playback"));
        await player.StopAsync(default);
    }
}
