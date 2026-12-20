using System.Collections.Concurrent;
using NextPlayer.Domain.Models;
using NextPlayer.Infrastructure.Playback;
using Xunit;
namespace NextPlayer.IntegrationTests;
public sealed class AdvancedPlaybackTests
{
    [Fact]
    public async Task RateAdvancesMediaClockAndLoopWrapsThenDisablesAndStopResets()
    {
        await using var engine = new VlcPlaybackEngine(new TestLog(),audioOnly:true);
        // Suppress physical output without invoking a dummy video decoder.
        engine.Player.SetAudioFormat("S16N",48000,2);
        engine.Player.SetAudioCallbacks((_,_,_,_) => {},null,null,null,null);
        var snapshots = new ConcurrentQueue<PlaybackSnapshot>();
        engine.Changed += (_,value) => snapshots.Enqueue(value);
        async Task<PlaybackSnapshot> Wait(Func<PlaybackSnapshot,bool> predicate)
        { var until = DateTime.UtcNow.AddSeconds(12); while (DateTime.UtcNow < until) { var last = snapshots.LastOrDefault(); if (last is not null && predicate(last)) return last; await Task.Delay(40); } throw new TimeoutException(string.Join('\n',snapshots.TakeLast(5))); }
        var path = Path.Combine(Environment.GetEnvironmentVariable("NEXTPLAYER_MEDIA_DIR")!,"sample.wav");
        await engine.OpenAsync(path,default); await Wait(x => x.State == PlaybackState.Playing && x.TimeMs > 300);
        await engine.SetRateAsync(2,default); await Task.Delay(500); var start = snapshots.Last().TimeMs;
        await Task.Delay(1000); var elapsed = snapshots.Last().TimeMs-start; Assert.InRange(elapsed,1400,2700);
        await engine.SetPausedAsync(true,default); var paused = await Wait(x => x.State == PlaybackState.Paused); await Task.Delay(300); Assert.InRange(Math.Abs(snapshots.Last().TimeMs-paused.TimeMs),0,150);
        await engine.SetRateAsync(1,default); await engine.SetLoopAsync(new(1000,2200),default); await engine.SetPausedAsync(false,default);
        await Wait(x => x.Loop is not null && x.TimeMs >= 1500); var firstCycle = snapshots.Count;
        await Wait(x => snapshots.Count > firstCycle+3 && x.TimeMs < 1400 && x.State == PlaybackState.Playing);
        await engine.SetLoopAsync(null,default); await Wait(x => x.Loop is null && x.TimeMs > 2700);
        var choices = await engine.GetChoicesAsync(default); Assert.Contains(choices.Audio,x => x.Id >= 0); await engine.SelectAudioAsync(choices.Audio.First(x => x.Id >= 0).Id,default);
        await Assert.ThrowsAsync<ArgumentException>(() => engine.SetRateAsync(1.25,default));
        await Assert.ThrowsAsync<NotSupportedException>(() => engine.SelectAudioAsync(99999,default));
        await engine.SetLoopAsync(new(28000,30000),default); await Wait(x => x.TimeMs >= 28800);
        int beforeEnd = snapshots.Count;
        await Wait(x => snapshots.Count > beforeEnd+3 && x.TimeMs >= 28000 && x.TimeMs < 28700 && x.State == PlaybackState.Playing && x.Loop is not null);
        await engine.StopAsync(default); await Wait(x => x.State == PlaybackState.Stopped && x.Loop is null);
    }
}
