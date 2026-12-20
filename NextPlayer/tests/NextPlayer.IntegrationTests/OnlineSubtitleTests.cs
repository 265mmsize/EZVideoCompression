using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using NextPlayer.Domain.Models;
using NextPlayer.Infrastructure.Playback;
using Xunit;

namespace NextPlayer.IntegrationTests;

public sealed class OnlineSubtitleTests
{
    [Fact]
    public async Task AttachesAndSelectsSrtWithoutReopeningAndRejectsWrongOrStoppedMedia()
    {
        var directory = Environment.GetEnvironmentVariable("NEXTPLAYER_MEDIA_DIR")
            ?? throw new InvalidOperationException("Test media directory is required");
        var source = Path.GetFullPath(Path.Combine(directory, "sample.mp4"));
        var subtitle = Path.Combine(directory, "sample.srt");
        var originalHash = SHA256.HashData(await File.ReadAllBytesAsync(subtitle));
        var snapshots = new ConcurrentQueue<PlaybackSnapshot>();
        var pixels = Marshal.AllocHGlobal(320 * 180 * 4);
        try
        {
            await using var engine = new VlcPlaybackEngine(new TestLog());
            // Test-only memory sinks permit inspecting real VLC subtitle tracks without a workstation renderer.
            engine.Player.SetVideoFormat("RV32", 320, 180, 320 * 4);
            engine.Player.SetVideoCallbacks((_, planes) => { Marshal.WriteIntPtr(planes, pixels); return IntPtr.Zero; }, null, (_, _) => { });
            engine.Player.SetAudioFormat("S16N", 48000, 2);
            engine.Player.SetAudioCallbacks((_, _, _, _) => { }, null, null, null, null);
            engine.Changed += (_, value) => snapshots.Enqueue(value);
            async Task Wait(Func<bool> condition)
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(12));
                while (!condition()) await Task.Delay(40, timeout.Token);
            }
            await engine.OpenAsync(source, default);
            await Wait(() => snapshots.LastOrDefault() is { State: PlaybackState.Playing, TimeMs: > 500, DisplayedPictures: > 0 });
            await engine.SetPausedAsync(true, default);
            await Wait(() => snapshots.LastOrDefault()?.State == PlaybackState.Paused);
            var before = snapshots.Last();
            await Assert.ThrowsAsync<InvalidOperationException>(() => engine.LoadSubtitleForMediaAsync(Path.Combine(directory, "sample.mkv"), subtitle, default));
            await engine.LoadSubtitleForMediaAsync(source, subtitle, default);
            await Task.Delay(200);
            Assert.Equal(PlaybackState.Paused, snapshots.Last().State);
            Assert.InRange(Math.Abs(snapshots.Last().TimeMs - before.TimeMs), 0, 150);
            await engine.SetPausedAsync(false, default);
            using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(8));
            while (true)
            {
                var choices = await engine.GetChoicesAsync(deadline.Token);
                if (choices.Subtitles.Any(track => track.Id >= 0) && choices.SubtitleId >= 0) break;
                await Task.Delay(40, deadline.Token);
            }
            Assert.Equal(source, snapshots.Last().SourcePath);
            var selected = (await engine.GetChoicesAsync(default)).SubtitleId;
            async Task WaitSubtitle(int id)
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                while ((await engine.GetChoicesAsync(timeout.Token)).SubtitleId != id) await Task.Delay(40,timeout.Token);
            }
            var updates = 0;
            await Assert.ThrowsAsync<InvalidOperationException>(() => engine.SetDualCaptionAsync(Path.Combine(directory,"sample.mkv"),true,()=>{updates++;return Task.CompletedTask;},default));
            Assert.Equal(0,updates);
            await engine.SetDualCaptionAsync(source,true,()=>{updates++;return Task.CompletedTask;},default);
            await WaitSubtitle(-1);
            Assert.Equal(1,updates);
            await engine.SetDualCaptionAsync(source,false,()=>Task.CompletedTask,default);
            await WaitSubtitle(selected);
            await engine.StopAsync(default);
            await Assert.ThrowsAsync<InvalidOperationException>(() => engine.LoadSubtitleForMediaAsync(source, subtitle, default));
            Assert.Equal(originalHash, SHA256.HashData(await File.ReadAllBytesAsync(subtitle)));
        }
        finally { Marshal.FreeHGlobal(pixels); }
    }
}
