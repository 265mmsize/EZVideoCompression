using System.Globalization;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using NextPlayer.Domain.Models;

namespace NextPlayer.Desktop.ViewModels;

public sealed record RepeatChoice(RepeatMode Value,string Name);
public sealed partial class PreferencesViewModel : ObservableObject, IAsyncDisposable
{
    private readonly MainViewModel player;
    private readonly CancellationTokenSource lifetime = new();
    private bool disposed;
    [ObservableProperty] private bool dspEnabled;
    [ObservableProperty] private bool dspVoice;
    [ObservableProperty] private bool dspNormalize;
    [ObservableProperty] private bool dspLimiter;
    [ObservableProperty] private bool dspSpatial;
    [ObservableProperty] private double dspVoiceAmount;
    [ObservableProperty] private double dspSpatialAmount;
    [ObservableProperty] private double dspCeilingDb;
    [ObservableProperty] private bool darkTheme;
    [ObservableProperty] private bool alwaysOnTop;
    [ObservableProperty] private bool playlistVisible;
    [ObservableProperty] private bool autoNext;
    [ObservableProperty] private bool resumePosition;
    [ObservableProperty] private RepeatMode repeat;
    [ObservableProperty] private int volume;
    [ObservableProperty] private bool muted;
    [ObservableProperty] private string seekStep = "5";
    [ObservableProperty] private string presets = "";
    [ObservableProperty] private string message = "변경 후 적용 또는 확인을 누르세요.";
    [ObservableProperty] private bool isBusy;
    public IReadOnlyList<RepeatChoice> RepeatModes { get; } = [new(RepeatMode.None,"반복 없음"),new(RepeatMode.One,"한 파일 반복"),new(RepeatMode.All,"전체 반복")];
    public event Action? CloseRequested;
    public PreferencesViewModel(MainViewModel player) { this.player = player; Load(player.CurrentSettings); }
    private void Load(PlayerSettings value)
    {
        DspEnabled = value.Dsp.Enabled; DspVoice = value.Dsp.Voice; DspNormalize = value.Dsp.Normalize;
        DspLimiter = value.Dsp.Limiter; DspSpatial = value.Dsp.Spatial;
        DspVoiceAmount = value.Dsp.VoiceAmount; DspSpatialAmount = value.Dsp.SpatialAmount; DspCeilingDb = value.Dsp.CeilingDb;
        DarkTheme = value.DarkTheme; AlwaysOnTop = value.AlwaysOnTop; PlaylistVisible = value.PlaylistVisible;
        AutoNext = value.AutoNext; ResumePosition = value.ResumePosition; Repeat = value.Repeat; Volume = value.Volume; Muted = value.Muted;
        SeekStep = value.SeekStepSeconds.ToString(CultureInfo.InvariantCulture); Presets = string.Join(',',value.RatePresets.Select(x => x.ToString(CultureInfo.InvariantCulture)));
    }
    private PlayerSettings Draft() => PlayerSettings.Validate(player.CurrentSettings with {
        Dsp = new() { Enabled = DspEnabled, Voice = DspVoice, Normalize = DspNormalize, Limiter = DspLimiter, Spatial = DspSpatial,
            VoiceAmount = DspVoiceAmount, SpatialAmount = DspSpatialAmount, CeilingDb = DspCeilingDb },
        DarkTheme = DarkTheme, AlwaysOnTop = AlwaysOnTop, PlaylistVisible = PlaylistVisible,
        AutoNext = AutoNext, ResumePosition = ResumePosition, Repeat = Repeat, Volume = Volume, Muted = Muted,
        SeekStepSeconds = int.Parse(SeekStep,CultureInfo.InvariantCulture),
        RatePresets = Presets.Split(',').Select(x => PlaybackValues.Rate(double.Parse(x.Trim(),CultureInfo.InvariantCulture))).ToArray()
    });
    private async Task<bool> SaveAsync()
    {
        if (IsBusy || disposed) return false; IsBusy = true;
        try { await player.ApplyPreferencesAsync(Draft(),lifetime.Token); Message = "설정을 저장하고 적용했습니다."; return true; }
        catch (OperationCanceledException) when (lifetime.IsCancellationRequested) { return false; }
        catch (Exception e) { Message = "오류: " + e.Message; return false; }
        finally { IsBusy = false; }
    }
    [RelayCommand] private async Task ApplyAsync() => await SaveAsync();
    [RelayCommand] private async Task AcceptAsync() { if (await SaveAsync()) CloseRequested?.Invoke(); }
    [RelayCommand] private void Cancel() { if (!IsBusy) CloseRequested?.Invoke(); }
    [RelayCommand] private void Reset() { if (!IsBusy) { Load(new PlayerSettings()); Message = "기본값을 불러왔습니다. 적용하면 저장됩니다."; } }
    public async ValueTask DisposeAsync()
    {
        if (disposed) return; disposed = true;
        lifetime.Cancel();
        await Task.WhenAll(ApplyCommand.ExecutionTask ?? Task.CompletedTask,AcceptCommand.ExecutionTask ?? Task.CompletedTask);
        lifetime.Dispose();
    }
}
