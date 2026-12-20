using CommunityToolkit.Mvvm.ComponentModel;
using NextPlayer.Contracts;
using NextPlayer.Domain.Models;

namespace NextPlayer.Desktop.ViewModels;

/// <summary>Analysis state is independent of WPF imaging and the playback clock.</summary>
public sealed partial class FrameAnalysisViewModel(IFrameAnalysisService service) : ObservableObject, IAsyncDisposable
{
    private IFrameSession? session;
    private long ordinal;
    [ObservableProperty] private string frameNumber = "1";
    [ObservableProperty] private string frameTime = "0";
    [ObservableProperty] private string label = "";
    [ObservableProperty] private byte[]? png;
    public bool IsOpen => session is not null;
    public async Task OpenAsync(string path, double seconds, IProgress<AnalysisProgress> progress, CancellationToken token)
    {
        if (session is not null) await session.DisposeAsync(); session = null;
        session = await service.OpenAsync(path,progress,token);
        ordinal = await session.FindTimeAsync(seconds,token); await RenderAsync(token);
    }
    public async Task GoToFrameAsync(CancellationToken token)
    {
        long target = long.Parse(FrameNumber,System.Globalization.CultureInfo.InvariantCulture)-1;
        if (target < 0 || target >= Require().Count) throw new ArgumentOutOfRangeException(nameof(FrameNumber));
        ordinal = target; await RenderAsync(token);
    }
    public async Task GoToTimeAsync(CancellationToken token) { ordinal = await Require().FindTimeAsync(PlaybackValues.ParseTime(FrameTime)/1000d,token); await RenderAsync(token); }
    public async Task StepAsync(int direction,bool key,CancellationToken token)
    { var current = Require(); ordinal = key ? await current.FindKeyFrameAsync(ordinal,direction,token) : Math.Clamp(ordinal+direction,0,current.Count-1); await RenderAsync(token); }
    private IFrameSession Require() => session ?? throw new InvalidOperationException("분석을 먼저 시작하세요.");
    private async Task RenderAsync(CancellationToken token)
    {
        var current = Require(); var image = await current.RenderAsync(ordinal,token); token.ThrowIfCancellationRequested();
        Png = image.Png.ToArray(); FrameNumber = (ordinal+1).ToString();
        Label = $"{ordinal+1:N0} / {current.Count:N0} · PTS {image.Frame.Pts} · time_base {current.Media.Video!.TimeBase} · {image.Frame.Seconds:F6}s · {image.Frame.PictureType} · Key={image.Frame.KeyFrame} · 가변 간격={current.VariableIntervals}";
    }
    public async ValueTask DisposeAsync() { if (session is not null) { await session.DisposeAsync(); session = null; } }
}
