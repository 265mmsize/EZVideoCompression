using LibVLCSharp.Shared;
using NextPlayer.Domain.Models;
namespace NextPlayer.Infrastructure.Playback;

public sealed partial class VlcPlaybackEngine
{
    private double wantedRate = 1;
    private LoopRange? loop;
    private bool loopPending;
    private bool restartLoop;
    private DateTime loopRequested;
    private bool dualCaptionActive;
    private int savedSubtitleId = -1;
    private void ResetDualCaption(bool restoreSelection)
    {
        if (dualCaptionActive && restoreSelection)
        {
            var id = Player.SpuDescription.Any(track => track.Id == savedSubtitleId) ? savedSubtitleId : -1;
            Player.SetSpu(id);
        }
        dualCaptionActive = false; savedSubtitleId = -1;
    }
    public Task SetDualCaptionAsync(string expectedMediaPath, bool enabled, Func<Task> updateOverlay, CancellationToken token) => ExecuteAsync(async () =>
    {
        if (input is null || state is not (PlaybackState.Playing or PlaybackState.Paused) ||
            !StringComparer.OrdinalIgnoreCase.Equals(input.FullName, Path.GetFullPath(expectedMediaPath)))
            throw new InvalidOperationException("재생 영상이 변경되어 이중 자막을 적용하지 않았습니다.");
        var previousActive = dualCaptionActive; var previousSaved = savedSubtitleId; var previousSelected = Player.Spu;
        try
        {
            if (enabled)
            {
                if (!dualCaptionActive) { savedSubtitleId = Player.Spu; dualCaptionActive = true; }
                if (Player.Spu != -1 && !Player.SetSpu(-1)) throw new NotSupportedException("기존 자막을 숨기지 못했습니다.");
            }
            else ResetDualCaption(true);
            // Keep the media mutation gate until the guarded WPF update finishes.
            await updateOverlay();
        }
        catch
        {
            dualCaptionActive = previousActive; savedSubtitleId = previousSaved;
            Player.SetSpu(previousSelected);
            throw;
        }
    }, token);
    public Task SetRateAsync(double rate, CancellationToken token) => ExecuteAsync(() =>
    {
        PlaybackValues.Rate(rate);
        if (state is not (PlaybackState.Playing or PlaybackState.Paused)) throw new InvalidOperationException("재생 중에 배속을 설정하세요.");
        if (Player.SetRate((float)rate) != 0) throw new NotSupportedException("이 미디어에서 요청한 배속을 사용할 수 없습니다.");
        wantedRate = rate;
    }, token);
    public Task SetPausedAsync(bool paused, CancellationToken token) => ExecuteAsync(() =>
    {
        if (state is PlaybackState.Playing or PlaybackState.Paused)
        { PausePlayer(paused); state = paused ? PlaybackState.Paused : PlaybackState.Playing; }
    }, token);
    public Task SetLoopAsync(LoopRange? range, CancellationToken token) => ExecuteAsync(() =>
    {
        if (range is not null)
        {
            if (!Player.IsSeekable) throw new NotSupportedException("탐색 가능한 미디어에서만 A-B 반복을 사용할 수 있습니다.");
            LoopRange.Validate(range.StartMs, range.EndMs, Player.Length);
            SeekPlayer(range.StartMs);
        }
        loop = range; loopPending = false; restartLoop = false;
    }, token);
    private void ApplyLoop()
    {
        if (loop is null) return;
        if (state == PlaybackState.Ended && media is not null)
        {
            if (!PlayMedia(media)) { loop = null; error = "A-B 반복을 재시작하지 못했습니다."; return; }
            state = PlaybackState.Opening; openingAt = DateTime.UtcNow; restartLoop = true; loopPending = true; loopRequested = DateTime.UtcNow;
        }
        if (state != PlaybackState.Playing) return;
        if (restartLoop) { SeekPlayer(loop.StartMs); restartLoop = false; loopRequested = DateTime.UtcNow; }
        if (loopPending)
        {
            if (Player.Time < loop.EndMs && Player.Time >= loop.StartMs) { loopPending = false; return; }
            if (DateTime.UtcNow - loopRequested > TimeSpan.FromSeconds(3))
            { loop = null; loopPending = false; error = "A-B 탐색 응답이 없어 반복을 해제했습니다."; }
            return;
        }
        if (Player.Time >= loop.EndMs || Player.Time < loop.StartMs - 100)
        { SeekPlayer(loop.StartMs); loopPending = true; loopRequested = DateTime.UtcNow; }
    }
    public async Task<PlaybackChoices> GetChoicesAsync(CancellationToken token)
    {
        PlaybackChoices result = new([], [], -1, -1, 0);
        await ExecuteAsync(() =>
        {
            result = new(Player.AudioTrackDescription.Select(x => new PlaybackTrack(x.Id, x.Name ?? $"Audio {x.Id}")).ToArray(),
                Player.SpuDescription.Select(x => new PlaybackTrack(x.Id, x.Name ?? $"Subtitle {x.Id}")).ToArray(),
                Player.AudioTrack, Player.Spu, Player.SpuDelay / 1000);
        }, token);
        return result;
    }
    public Task SelectAudioAsync(int id, CancellationToken token) => ExecuteAsync(() =>
    { if (!Player.AudioTrackDescription.Any(x => x.Id == id) || !Player.SetAudioTrack(id)) throw new NotSupportedException("오디오 트랙을 선택하지 못했습니다."); }, token);
    public Task SelectSubtitleAsync(int id, CancellationToken token) => ExecuteAsync(() =>
    {
        if (id != -1 && !Player.SpuDescription.Any(x => x.Id == id)) throw new NotSupportedException("자막 트랙을 선택하지 못했습니다.");
        if (dualCaptionActive) { savedSubtitleId = id; if (Player.Spu != -1) Player.SetSpu(-1); }
        else if (!Player.SetSpu(id)) throw new NotSupportedException("자막 트랙을 선택하지 못했습니다.");
    }, token);
    public Task LoadSubtitleAsync(string path, CancellationToken token) => ExecuteAsync(() =>
    {
        if (!File.Exists(path)) throw new FileNotFoundException("자막 파일이 없습니다.", path);
        if (!Player.AddSlave(MediaSlaveType.Subtitle, new Uri(Path.GetFullPath(path)).AbsoluteUri, !dualCaptionActive))
            throw new NotSupportedException("외부 자막을 연결하지 못했습니다.");
    }, token);
    public Task LoadSubtitleForMediaAsync(string expectedMediaPath, string subtitlePath, CancellationToken token) => ExecuteAsync(() =>
    {
        // This check shares the same gate as OpenAsync. A queued subtitle cannot attach to a new video.
        if (input is null || state is not (PlaybackState.Playing or PlaybackState.Paused) ||
            !StringComparer.OrdinalIgnoreCase.Equals(input.FullName, Path.GetFullPath(expectedMediaPath)))
            throw new InvalidOperationException("재생 영상이 변경되어 자막을 적용하지 않았습니다.");
        if (!File.Exists(subtitlePath)) throw new FileNotFoundException("자막 파일이 없습니다.", subtitlePath);
        if (!Player.AddSlave(MediaSlaveType.Subtitle, new Uri(Path.GetFullPath(subtitlePath)).AbsoluteUri, !dualCaptionActive))
            throw new NotSupportedException("외부 자막을 연결하지 못했습니다.");
    }, token);
    public Task SetSubtitleDelayAsync(long milliseconds, CancellationToken token) => ExecuteAsync(() =>
    {
        if (milliseconds is < -3600000 or > 3600000) throw new ArgumentOutOfRangeException(nameof(milliseconds));
        if (!Player.SetSpuDelay(checked(milliseconds * 1000))) throw new NotSupportedException("자막을 선택한 뒤 싱크를 조정하세요.");
    }, token);
}
