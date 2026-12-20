using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using NextPlayer.Domain.Models;
using NextPlayer.Infrastructure.Playback;
using Xunit;

namespace NextPlayer.IntegrationTests;

public sealed class RequiresAudioEndpointAttribute : FactAttribute
{
    public RequiresAudioEndpointAttribute()
    {
        if (Environment.GetEnvironmentVariable("NEXTPLAYER_SKIP_AUDIO_DEVICE_TEST") == "1")
            Skip = "Runner explicitly reports no interactive audio endpoint; production output test requires a Windows workstation.";
    }
}
public sealed class PlaybackTests
{
    [RequiresAudioEndpoint]
    public async Task FullManagedOutputQueueBackpressuresDecoderAndStopReleasesIt()
    {
        await using var engine = new VlcPlaybackEngine(new TestLog(), audioOnly: true);
        using var output = new PcmWaveOutput();
        var memory = Marshal.AllocHGlobal(288000 * 2);
        try
        {
            Marshal.Copy(new short[288000], 0, memory, 288000);
            const long future = 9000000000000000;
            for (var i = 0; i < 4; i++) output.Enqueue(memory, 24000, future + i * 500000);
            var decoder = Task.Run(() => output.Enqueue(memory, 144000, future + 2000000));
            await Task.Delay(100);
            Assert.False(decoder.IsCompleted); Assert.Null(output.Error);
            output.Suspend();
            await decoder.WaitAsync(TimeSpan.FromSeconds(2));
            output.Flush(); output.Resume(); Assert.Null(output.Error);
        }
        finally { Marshal.FreeHGlobal(memory); }
    }
    [RequiresAudioEndpoint]
    public async Task ManagedDspActuallySubmitsAudioAndHandlesPauseSeekMuteAndClose()
    {
        var directory = Environment.GetEnvironmentVariable("NEXTPLAYER_MEDIA_DIR")!;
        await using var engine = new VlcPlaybackEngine(new TestLog(), audioOnly: true, managedAudio: true);
        await engine.SetDspAsync(new() { Enabled = true, Voice = true, CeilingDb = -12 }, default);
        await engine.OpenAsync(Path.Combine(directory, "sample.wav"), default);
        async Task Wait(Func<bool> condition)
        {
            using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            while (!condition()) await Task.Delay(30, deadline.Token);
        }
        await Wait(() => engine.DspPlayedBuffers > 3);
        Assert.InRange(engine.DspPeak, 0.0001, .252);
        await engine.TogglePauseAsync(default);
        await Task.Delay(250); var count = engine.DspPlayedBuffers;
        await Task.Delay(250); Assert.Equal(count, engine.DspPlayedBuffers);
        await engine.TogglePauseAsync(default);
        await engine.SeekAsync(5000, default);
        await Wait(() => engine.DspPlayedBuffers > count + 3);
        await engine.SetVolumeAsync(60, true, default);
        await Wait(() => engine.DspPeak == 0);
        await engine.SetVolumeAsync(60, false, default);
        await Wait(() => engine.DspPeak > 0);
        await engine.SetDspAsync(new() { Enabled = false }, default);
        await engine.StopAsync(default);
    }
    [Theory]
    [InlineData("sample.mp4")]
    [InlineData("sample.mkv")]
    [InlineData("sample-vfr.mp4")]
    [InlineData("sample.wav")]
    public async Task RealVlcDecodesNonSilentPcmSupportsPauseSeekVolumeAndStop(string file)
    {
        var media = Path.Combine(Environment.GetEnvironmentVariable("NEXTPLAYER_MEDIA_DIR")
            ?? throw new InvalidOperationException("Run scripts/test.ps1 to generate test media"), file);
        await using var engine = new VlcPlaybackEngine(new TestLog(), audioOnly: true);
        var snapshots = new ConcurrentQueue<PlaybackSnapshot>();
        engine.Changed += (_, value) => snapshots.Enqueue(value);
        int peak = 0;
        engine.Player.SetAudioFormat("S16N", 48000, 2);
        engine.Player.SetAudioCallbacks((_, samples, count, _) =>
        {
            // This test-only PCM sink replaces the speaker output. Production uses VLC's real audio output.
            var buffer = new short[checked((int)count * 2)]; Marshal.Copy(samples, buffer, 0, buffer.Length);
            var value = buffer.Select(x => Math.Abs((int)x)).DefaultIfEmpty().Max();
            int old; do { old = Volatile.Read(ref peak); if (old >= value) break; } while (Interlocked.CompareExchange(ref peak, value, old) != old);
        }, null, null, null, null);
        async Task<PlaybackSnapshot> Wait(Func<PlaybackSnapshot, bool> predicate)
        {
            var until = DateTime.UtcNow.AddSeconds(15);
            while (DateTime.UtcNow < until)
            {
                var last = snapshots.LastOrDefault();
                if (last is not null && predicate(last)) return last;
                await Task.Delay(50);
            }
            throw new TimeoutException(string.Join("\n", snapshots.TakeLast(5)));
        }
        await engine.OpenAsync(media, default);
        var playing = await Wait(x => x.State == PlaybackState.Playing && x.TimeMs > 300 && x.DecodedAudio > 0);
        Assert.True(playing.AudioTrackCount > 0);
        Assert.Equal(file.EndsWith(".wav") ? 0 : 1, playing.VideoTrackCount); // Metadata; rendering is covered by WPF UI tests.
        Assert.True(Volatile.Read(ref peak) > 100, "PCM should contain the generated sine tone, not silence");
        await engine.TogglePauseAsync(default);
        var paused = await Wait(x => x.State == PlaybackState.Paused);
        await Task.Delay(400);
        Assert.InRange(Math.Abs(snapshots.Last().TimeMs - paused.TimeMs), 0, 150);
        await engine.SeekAsync(5000, default);
        // A paused VLC seek may update the clock only after resuming; phase 1 doesn't claim frame stepping.
        await engine.TogglePauseAsync(default);
        await Wait(x => x.State == PlaybackState.Playing && x.TimeMs >= 4800);
        // amem custom PCM callbacks replace the audio device and don't expose its volume/mute.
        // Those controls are tested separately with the production audio output below.
        using var cancellation = new CancellationTokenSource(); cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => engine.OpenAsync(media, cancellation.Token));
        await engine.StopAsync(default);
        await Wait(x => x.State == PlaybackState.Stopped);
        await Assert.ThrowsAsync<FileNotFoundException>(() => engine.OpenAsync(media + ".missing", default));
    }
    [RequiresAudioEndpoint]
    public async Task ProductionAudioOutputPlaysBuffersAndSupportsVolumeMuteAndUnmute()
    {
        var path = Path.Combine(Environment.GetEnvironmentVariable("NEXTPLAYER_MEDIA_DIR")!, "sample.mp4");
        await using var engine = new VlcPlaybackEngine(new TestLog(), audioOnly: true);
        PlaybackSnapshot? last = null;
        engine.Changed += (_, value) => Volatile.Write(ref last, value);
        await engine.OpenAsync(path, default);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(12));
        while (Volatile.Read(ref last)?.PlayedAudioBuffers is not > 0) await Task.Delay(50, timeout.Token);
        async Task AudioSettled(Func<bool> condition)
        {
            using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(3));
            while (!condition()) await Task.Delay(25, deadline.Token); // mmdevice applies commands asynchronously.
        }
        await engine.SetVolumeAsync(32, false, default); await AudioSettled(() => engine.Player.Volume == 32);
        await engine.SetVolumeAsync(32, true, default); await AudioSettled(() => engine.Player.Mute);
        await engine.SetVolumeAsync(45, false, default); await AudioSettled(() => !engine.Player.Mute && engine.Player.Volume == 45);
    }
    [Fact]
    public async Task CorruptMediaProducesExplicitErrorAndCanBeReplaced()
    {
        var directory = Environment.GetEnvironmentVariable("NEXTPLAYER_MEDIA_DIR")!;
        await using var engine = new VlcPlaybackEngine(new TestLog(), audioOnly: true);
        PlaybackSnapshot? last = null;
        engine.Changed += (_, value) => Volatile.Write(ref last, value);
        await Assert.ThrowsAsync<InvalidDataException>(() => engine.OpenAsync(Path.Combine(directory, "corrupt.mp4"), default));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        while (Volatile.Read(ref last)?.State != PlaybackState.Error) await Task.Delay(50, timeout.Token);
        Assert.NotNull(last?.Error);
        await engine.OpenAsync(Path.Combine(directory, "sample.mp4"), default);
        while (Volatile.Read(ref last)?.State != PlaybackState.Playing) await Task.Delay(50, timeout.Token);
    }
}
