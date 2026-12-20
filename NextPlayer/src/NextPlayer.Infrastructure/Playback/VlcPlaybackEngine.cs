using LibVLCSharp.Shared;
using NextPlayer.Contracts;
using NextPlayer.Domain.Models;
namespace NextPlayer.Infrastructure.Playback;

/// <summary>All native mutations/stop run on worker threads under one gate. VLC owns demux/decode/audio clocks.</summary>
public sealed partial class VlcPlaybackEngine : IPlaybackEngine, IAdvancedPlaybackEngine, IAudioDspEngine
{
    private readonly SemaphoreSlim gate = new(1, 1);
    private readonly CancellationTokenSource lifetime = new();
    private readonly LibVLC lib;
    private readonly IAppLog log;
    private readonly Task monitor;
    private readonly PcmWaveOutput? pcmOutput;
    public int DspPlayedBuffers => pcmOutput?.PlayedBuffers ?? 0;
    public double DspPeak => pcmOutput?.Peak ?? 0;
    private Media? media;
    private volatile PlaybackState state = PlaybackState.Empty;
    private string? error;
    private int wantedVolume = 80;
    private bool wantedMute;
    private bool disposed;
    private int applyAudio;
    private FileInfo? input;
    private int audioTracks, videoTracks;
    private readonly int preparseTimeoutMs;
    private DateTime openingAt;
    public MediaPlayer Player { get; }
    public event EventHandler<PlaybackSnapshot>? Changed;

    public VlcPlaybackEngine(IAppLog log, bool audioOnly = false, int preparseTimeoutMs = 2500, bool managedAudio = false)
    {
        if (preparseTimeoutMs is < 1 or > 10000) throw new ArgumentOutOfRangeException(nameof(preparseTimeoutMs));
        this.log = log;
        this.preparseTimeoutMs = preparseTimeoutMs;
        Core.Initialize();
        var options = new List<string> { "--no-video-title-show", "--no-metadata-network-access", "--no-lua", audioOnly ? "--avcodec-hw=none" : "--avcodec-hw=any" };
        // Audio-only service tests do not create an artificial dummy video renderer.
        // Actual video decoding/presentation is tested through the WPF VideoView, including VFR.
        if (audioOnly) options.Add("--no-video");
        lib = new LibVLC(options.ToArray());
        lib.Log += OnLog;
        Player = new MediaPlayer(lib) { EnableMouseInput = false, EnableKeyInput = false };
        if (managedAudio)
        {
            try
            {
                pcmOutput = new PcmWaveOutput();
                Player.SetAudioFormat("S16N", 48000, 2);
                Player.SetAudioCallbacks((_, samples, count, pts) => pcmOutput.Enqueue(samples, count, pts),
                    (_, date) => pcmOutput.Pause(true, date), (_, date) => pcmOutput.Pause(false, date),
                    (_, _) => pcmOutput.Flush(), _ => pcmOutput.Drain());
            }
            catch (Exception e) { log.Error(e, "Managed PCM output unavailable; using LibVLC default output"); pcmOutput?.Dispose(); pcmOutput = null; }
        }
        Player.EncounteredError += OnError;
        Player.EndReached += OnEnd;
        Player.Playing += OnPlaying;
        monitor = MonitorAsync(lifetime.Token);
    }
    private void OnLog(object? sender, LogEventArgs e) { if (e.Level == LogLevel.Error) log.Info($"VLC {e.Module}: {e.Message}"); }
    private void OnError(object? sender, EventArgs e) { error = "미디어를 디코딩할 수 없습니다. 손상 여부 또는 코덱을 확인하세요."; state = PlaybackState.Error; }
    private void OnEnd(object? sender, EventArgs e) => state = PlaybackState.Ended;
    // Never call back into libvlc from a libvlc event: native callbacks can hold internal locks.
    private void OnPlaying(object? sender, EventArgs e) { state = PlaybackState.Playing; Interlocked.Exchange(ref applyAudio, 1); }
    private void ApplyAudioSettings()
    {
        // Unmute first: some VLC outputs restore a cached gain when unmuted.
        if (pcmOutput is not null)
        {
            pcmOutput.SetVolume(wantedVolume, wantedMute);
            Player.Mute = false; Player.Volume = 100; return;
        }
        Player.Mute = wantedMute;
        if (!wantedMute) Player.Volume = wantedVolume;
    }
    public Task SetDspAsync(AudioDspSettings settings, CancellationToken token) => ExecuteAsync(() =>
    {
        AudioDspSettings.Validate(settings);
        if (settings.Enabled && pcmOutput is null) throw new NotSupportedException("자체 PCM 출력 장치를 사용할 수 없습니다. 기본 출력으로 재생합니다.");
        pcmOutput?.Configure(settings);
    }, token);
    private Task ExecuteAsync(Action action, CancellationToken token) => ExecuteAsync(() => { action(); return Task.CompletedTask; }, token);
    private Task ExecuteAsync(Func<Task> action, CancellationToken token) => Task.Run(async () =>
    {
        await gate.WaitAsync(token);
        try { token.ThrowIfCancellationRequested(); ObjectDisposedException.ThrowIf(disposed, this); await action(); }
        finally { gate.Release(); }
    }, token);

    public Task OpenAsync(string path, CancellationToken cancellationToken) => ExecuteAsync(async () =>
    {
        ResetDualCaption(true); StopPlayer(); state = PlaybackState.Opening; error = null;
        loop = null; loopPending = false;
        media?.Dispose(); media = null; audioTracks = 0; videoTracks = 0;
        try
        {
            var full = Path.GetFullPath(path); input = new FileInfo(full);
            if (!input.Exists) throw new FileNotFoundException("미디어 파일이 이동되었거나 삭제되었습니다.", full);
            using (File.Open(full, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) { }
            _ = input.Length; _ = input.LastWriteTimeUtc;
            media = new Media(lib, new Uri(full));
            media.AddOption(":no-sub-autodetect-file");
            var uri = new Uri(full);
            var clock = System.Diagnostics.Stopwatch.StartNew();
            var parsed = await media.Parse(uri.IsUnc ? MediaParseOptions.ParseNetwork : MediaParseOptions.ParseLocal, preparseTimeoutMs, cancellationToken);
            cancellationToken.ThrowIfCancellationRequested();
            RefreshTracks();
            log.Info($"Media preparse: status={parsed}; elapsedMs={clock.ElapsedMilliseconds}; unc={uri.IsUnc}; video={videoTracks}; audio={audioTracks}");
            if (parsed == MediaParsedStatus.Done && audioTracks + videoTracks == 0)
                throw new InvalidDataException("재생 가능한 영상·오디오 트랙이 없습니다. 파일 손상 또는 코덱을 확인하세요.");
            if (parsed == MediaParsedStatus.Failed)
                throw new InvalidDataException("미디어 사전 분석에 실패했습니다 (Failed). 파일 접근·네트워크 연결·미디어 형식을 확인하세요.");
            if (parsed != MediaParsedStatus.Done)
            {
                media.ParseStop();
                log.Info($"Preparse {parsed}: attempting actual playback; this is not evidence of corrupt media.");
            }
            openingAt = DateTime.UtcNow;
            if (!PlayMedia(media)) throw new InvalidOperationException("VLC가 미디어 재생을 시작하지 못했습니다.");
            log.Info($"Playback opened: {full}");
        }
        catch (OperationCanceledException) { state = PlaybackState.Stopped; throw; }
        catch (Exception e) { state = PlaybackState.Error; error = e.Message; throw; }
    }, cancellationToken);
    private void StopPlayer() { pcmOutput?.Suspend(); Player.Stop(); pcmOutput?.Flush(); }
    private bool PlayMedia(Media value) { pcmOutput?.Resume(); return Player.Play(value); }
    private void PausePlayer(bool paused)
    {
        if (paused) pcmOutput?.Suspend(); else pcmOutput?.Resume();
        Player.SetPause(paused);
    }
    private void SeekPlayer(long time)
    {
        pcmOutput?.Suspend();
        try { pcmOutput?.Flush(); Player.Time = time; }
        finally { pcmOutput?.Resume(); }
    }
    private void RefreshTracks()
    {
        var tracks = media?.Tracks ?? [];
        audioTracks = tracks.Count(x => x.TrackType == TrackType.Audio);
        videoTracks = tracks.Count(x => x.TrackType == TrackType.Video);
    }
    public Task TogglePauseAsync(CancellationToken cancellationToken) => ExecuteAsync(() =>
    {
        if (media is null) return;
        if (state == PlaybackState.Playing) { PausePlayer(true); state = PlaybackState.Paused; }
        else if (state == PlaybackState.Paused) { PausePlayer(false); state = PlaybackState.Playing; }
        else { openingAt = DateTime.UtcNow; if (!PlayMedia(media)) throw new InvalidOperationException("재생을 시작할 수 없습니다."); state = PlaybackState.Opening; }
    }, cancellationToken);
    public Task StopAsync(CancellationToken cancellationToken) => ExecuteAsync(() =>
    { loop = null; loopPending = false; ResetDualCaption(true); StopPlayer(); state = media is null ? PlaybackState.Empty : PlaybackState.Stopped; }, cancellationToken);
    public Task SeekAsync(long milliseconds, CancellationToken cancellationToken) => ExecuteAsync(() =>
    {
        if (!Player.IsSeekable || Player.Length <= 0) throw new InvalidOperationException("현재 미디어는 Seek를 지원하지 않습니다.");
        SeekPlayer(Math.Clamp(milliseconds, 0, Math.Max(0, Player.Length - 1)));
    }, cancellationToken);
    public Task SetVolumeAsync(int volume, bool muted, CancellationToken cancellationToken) => ExecuteAsync(() =>
    {
        if (volume is < 0 or > 100) throw new ArgumentOutOfRangeException(nameof(volume));
        wantedVolume = volume; wantedMute = muted;
        ApplyAudioSettings();
    }, cancellationToken);

    private async Task MonitorAsync(CancellationToken token)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(40));
        var ticks = 0;
        try
        {
            while (await timer.WaitForNextTickAsync(token))
            {
                PlaybackSnapshot snapshot;
                await gate.WaitAsync(token);
                try
                {
                    if (Interlocked.Exchange(ref applyAudio, 0) != 0)
                    {
                        RefreshTracks();
                        ApplyAudioSettings();
                        if (Player.SetRate((float)wantedRate) != 0) { wantedRate = 1; error = "이 미디어에서 요청 배속을 적용하지 못했습니다."; }
                    }
                    if (pcmOutput?.Error is { } outputError && state is PlaybackState.Playing or PlaybackState.Opening)
                    { StopPlayer(); state = PlaybackState.Error; error = outputError; }
                    ApplyLoop();
                    if (dualCaptionActive)
                    {
                        if (state is PlaybackState.Playing or PlaybackState.Paused) { if (Player.Spu != -1) Player.SetSpu(-1); }
                        else ResetDualCaption(true);
                    }
                    if (state == PlaybackState.Opening && DateTime.UtcNow - openingAt > TimeSpan.FromSeconds(20))
                    { StopPlayer(); state = PlaybackState.Error; error = "재생 시작 응답이 없습니다. 네트워크 연결과 파일 접근 상태를 확인하세요."; }
                    if (++ticks % 25 == 0 && input is not null && state is PlaybackState.Playing or PlaybackState.Paused)
                    {
                        var check = new FileInfo(input.FullName);
                        if (!check.Exists || check.Length != input.Length || check.LastWriteTimeUtc != input.LastWriteTimeUtc)
                        { StopPlayer(); state = PlaybackState.Error; error = "재생 중 원본 파일이 이동·삭제되거나 변경되었습니다."; }
                    }
                    var stats = media?.Statistics;
                    snapshot = new(state, Math.Max(0, Player.Time), Math.Max(0, Player.Length), Player.IsSeekable,
                        error, audioTracks, videoTracks, stats?.DecodedAudio ?? 0, stats?.DisplayedPictures ?? 0, input?.FullName,
                        pcmOutput?.PlayedBuffers ?? stats?.PlayedAudioBuffers ?? 0, Player.Rate, loop);
                }
                finally { gate.Release(); }
                Changed?.Invoke(this, snapshot);
            }
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { log.Info("Playback monitoring stopped"); }
        catch (Exception ex) { log.Error(ex, "Playback monitoring failed"); Changed?.Invoke(this, new(PlaybackState.Error, 0, 0, false, ex.Message)); }
    }
    public async ValueTask DisposeAsync()
    {
        if (disposed) return;
        lifetime.Cancel(); await monitor;
        await Task.Run(async () =>
        {
            await gate.WaitAsync();
            try
            {
                disposed = true;
                Player.EncounteredError -= OnError; Player.EndReached -= OnEnd; Player.Playing -= OnPlaying;
                StopPlayer(); Player.Dispose(); pcmOutput?.Dispose(); media?.Dispose(); lib.Log -= OnLog; lib.Dispose();
            }
            finally { gate.Release(); }
        });
        lifetime.Dispose();
    }
}
