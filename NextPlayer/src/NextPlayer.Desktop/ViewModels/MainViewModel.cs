using System.Collections.ObjectModel;
using System.IO;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using NextPlayer.Application.Services;
using NextPlayer.Contracts;
using NextPlayer.Domain.Models;

namespace NextPlayer.Desktop.ViewModels;

public partial class MainViewModel : ObservableObject
{
    private readonly IPlaybackEngine engine;
    private readonly IPlaylistService importer;
    private readonly IPlayerRepository repository;
    private readonly ISettingsStore settingsStore;
    private readonly IFilePicker picker;
    private readonly IUiDispatcher dispatcher;
    private readonly IAppLog log;
    private readonly CancellationTokenSource lifetime = new();
    private readonly SemaphoreSlim openGate = new(1, 1);
    private CancellationTokenSource? seekCancellation;
    private CancellationTokenSource? settingsCancellation;
    private CancellationTokenSource? importCancellation;
    private Task importTask = Task.CompletedTask;
    private Task seekTask = Task.CompletedTask, settingsTask = Task.CompletedTask, audioTask = Task.CompletedTask, historyTask = Task.CompletedTask;
    private bool initialized, updating, seenPlaying, handledEnd, closing;
    private bool relinking;
    private bool applyingPreferences;
    private DateTime lastHistory;
    private long resumeMs;
    private MediaEntry? current;
    private PlaybackSnapshot snapshot = new(PlaybackState.Empty, 0, 0, false);
    public ObservableCollection<MediaEntry> Items { get; } = [];
    public IEnumerable<MediaEntry> FilteredItems => Items.Where(x => x.Name.Contains(Search, StringComparison.OrdinalIgnoreCase));
    [ObservableProperty] private MediaEntry? selectedItem;
    [ObservableProperty] private string search = "";
    [ObservableProperty] private string currentName = "파일을 열어 재생을 시작하세요";
    [ObservableProperty] private string stateText = "준비";
    [ObservableProperty] private string status = "로컬 미디어 · 영상과 소리 재생";
    [ObservableProperty] private string? error;
    [ObservableProperty, NotifyPropertyChangedFor(nameof(IsWorking))] private bool isBusy;
    [ObservableProperty, NotifyPropertyChangedFor(nameof(IsWorking))] private PlaybackState state;
    [ObservableProperty] private double positionSeconds;
    [ObservableProperty] private double durationSeconds;
    [ObservableProperty] private bool canSeek;
    [ObservableProperty] private int volume = 80;
    [ObservableProperty] private bool muted;
    [ObservableProperty] private bool darkTheme = true;
    [ObservableProperty] private bool autoNext = true;
    [ObservableProperty] private bool resumePosition = true;
    [ObservableProperty] private int seekStepSeconds = 5;
    [ObservableProperty] private bool alwaysOnTop;
    [ObservableProperty] private bool playlistVisible = true;
    [ObservableProperty, NotifyPropertyChangedFor(nameof(RepeatText))] private RepeatMode repeat;
    [ObservableProperty] private bool fullScreen;
    [ObservableProperty] private double windowWidth = 1180;
    [ObservableProperty] private double windowHeight = 760;
    public bool IsWorking => IsBusy || State == PlaybackState.Opening;
    public string RepeatText => Repeat switch { RepeatMode.One => "한 곡 반복", RepeatMode.All => "전체 반복", _ => "반복 없음" };
    public string TimeText => $"{Format(PositionSeconds)} / {Format(DurationSeconds)}";
    public string? CurrentPath => current?.Path;
    public PlaybackSnapshot CurrentPlayback => snapshot;
    public Task PlayPauseControlledAsync(CancellationToken token) => TogglePlayAsync(token);
    public Task StopControlledAsync(CancellationToken token) => StopAsync(token);
    public async Task OpenControlledFileAsync(string path,CancellationToken token)
    {
        path = System.IO.Path.GetFullPath(path);
        if (!System.IO.File.Exists(path)) throw new FileNotFoundException("미디어 파일이 없습니다.",path);
        Error = null;
        var entry = Items.FirstOrDefault(x => string.Equals(x.Path,path,StringComparison.OrdinalIgnoreCase));
        if (entry is null)
        {
            await ImportPathsAsync([path],false,token); token.ThrowIfCancellationRequested();
            entry = Items.FirstOrDefault(x => string.Equals(x.Path,path,StringComparison.OrdinalIgnoreCase)) ?? throw new InvalidDataException(Error ?? "미디어를 목록에 추가하지 못했습니다.");
        }
        SelectedItem = entry;
        await PlayEntryAsync(entry,token);
    }
    public event Action? SourceChanging;
    public double[] RatePresets { get; private set; } = [0.5,1,1.5,2];
    public string RateText => $"{snapshot.RequestedRate:0.0}x";
    private AudioDspSettings dspSettings = new();
    public PlayerSettings CurrentSettings => Settings();
    public async Task ApplyPreferencesAsync(PlayerSettings value,CancellationToken token)
    {
        PlayerSettings.Validate(value);
        settingsCancellation?.Cancel(); await settingsTask;
        if (engine is IAudioDspEngine preflight) await preflight.SetDspAsync(value.Dsp,token);
        await settingsStore.SaveAsync(value,token);
        applyingPreferences = true;
        try
        {
            Volume = value.Volume; Muted = value.Muted; DarkTheme = value.DarkTheme;
            AutoNext = value.AutoNext; ResumePosition = value.ResumePosition; Repeat = value.Repeat;
            SeekStepSeconds = value.SeekStepSeconds; AlwaysOnTop = value.AlwaysOnTop; PlaylistVisible = value.PlaylistVisible;
            RatePresets = value.RatePresets.ToArray();
        }
        finally { applyingPreferences = false; }
        dspSettings = value.Dsp;
        await engine.SetVolumeAsync(Volume,Muted,token);
    }
    public Task ResetRateAsync() => SafeAsync(ct => ((IAdvancedPlaybackEngine)engine).SetRateAsync(1,ct),lifetime.Token);
    public void JumpRelative(int seconds) { if (CanSeek) PositionSeconds = Math.Clamp(PositionSeconds+seconds,0,DurationSeconds); }
    [RelayCommand] private void TogglePlaylist() => PlaylistVisible = !PlaylistVisible;
    private long? shortcutA;
    public Task AdjustRateAsync(int direction) => SafeAsync(ct => ((IAdvancedPlaybackEngine)engine).SetRateAsync(PlaybackValues.Rate(Math.Clamp(Math.Round(snapshot.RequestedRate + direction * 0.1,1),0.1,4)),ct),lifetime.Token);
    public void MarkLoopStart() { shortcutA = (long)(PositionSeconds*1000); Status = $"반복 A: {PlaybackValues.Time(shortcutA.Value)}"; }
    public Task MarkLoopEndAsync() => SafeAsync(ct => ((IAdvancedPlaybackEngine)engine).SetLoopAsync(LoopRange.Validate(shortcutA ?? throw new InvalidOperationException("[ 키로 A 지점을 먼저 지정하세요."),(long)(PositionSeconds*1000),(long)(DurationSeconds*1000)),ct),lifetime.Token);
    public Task DisableLoopAsync() => SafeAsync(ct => ((IAdvancedPlaybackEngine)engine).SetLoopAsync(null,ct),lifetime.Token);
    public Task AddQuickBookmarkAsync(IBookmarkRepository bookmarks) => SafeAsync(async ct => { await bookmarks.AddBookmarkAsync(CurrentPath ?? throw new InvalidOperationException("미디어를 먼저 여세요."),(long)(PositionSeconds*1000),"북마크 " + PlaybackValues.Time((long)(PositionSeconds*1000)),ct); Status = "북마크 저장 완료"; },lifetime.Token);
    public async Task SeekAdvancedAsync(long milliseconds, CancellationToken token) { resumeMs = 0; seekCancellation?.Cancel(); await seekTask; await engine.SeekAsync(milliseconds, token); }
    public async Task RelinkAdvancedAsync(string oldPath, string newPath, IBookmarkRepository bookmarks, CancellationToken token)
    {
        relinking = true;
        try
        {
            seekCancellation?.Cancel(); await Task.WhenAll(seekTask,historyTask);
            await openGate.WaitAsync(token);
            try
            {
            if (State is not PlaybackState.Error) await SaveCurrentAsync(token);
            await bookmarks.RelinkAsync(oldPath,newPath,token);
            await engine.StopAsync(token);
            current = null; snapshot = new(PlaybackState.Stopped,0,0,false); State = PlaybackState.Stopped;
            CanSeek = false; StateText = "정지"; Error = null;
            updating = true; PositionSeconds = 0; DurationSeconds = 0; updating = false;
            Items.Clear(); foreach (var item in await repository.LoadPlaylistAsync(token)) Items.Add(item);
            SelectedItem = Items.FirstOrDefault(x => string.Equals(x.Path,newPath,StringComparison.OrdinalIgnoreCase));
            OnPropertyChanged(nameof(FilteredItems)); CurrentName = "재연결 완료 · 재생목록에서 재생하세요";
            }
            finally { openGate.Release(); }
        }
        finally { relinking = false; }
    }
    public async Task SaveRatePresetsAsync(double[] values, CancellationToken token) { foreach (var value in values) PlaybackValues.Rate(value); settingsCancellation?.Cancel(); await settingsTask; var previous = RatePresets; RatePresets = values; try { await settingsStore.SaveAsync(Settings(),token); } catch { RatePresets = previous; throw; } }
    private static string Format(double seconds) => MediaTime.FormatSeconds(seconds);
    public MainViewModel(IPlaybackEngine engine, IPlaylistService importer, IPlayerRepository repository,
        ISettingsStore settingsStore, IFilePicker picker, IUiDispatcher dispatcher, IAppLog log)
    {
        this.engine = engine; this.importer = importer; this.repository = repository;
        this.settingsStore = settingsStore; this.picker = picker; this.dispatcher = dispatcher; this.log = log;
        engine.Changed += EngineChanged;
    }
    public async Task InitializeAsync(CancellationToken token)
    {
        await repository.InitializeAsync(token);
        PlayerSettings settings;
        try { settings = await settingsStore.LoadAsync(token); }
        catch (Exception e) when (e is not OperationCanceledException)
        { Report(e); settings = new(); }
        Volume = settings.Volume; Muted = settings.Muted; DarkTheme = settings.DarkTheme;
        RatePresets = settings.RatePresets;
        SeekStepSeconds = settings.SeekStepSeconds; AlwaysOnTop = settings.AlwaysOnTop; PlaylistVisible = settings.PlaylistVisible;
        AutoNext = settings.AutoNext; ResumePosition = settings.ResumePosition; Repeat = settings.Repeat;
        WindowWidth = settings.WindowWidth; WindowHeight = settings.WindowHeight;
        foreach (var item in await repository.LoadPlaylistAsync(token)) Items.Add(item);
        OnPropertyChanged(nameof(FilteredItems));
        initialized = true;
        dspSettings = settings.Dsp;
        if (engine is IAudioDspEngine dsp)
        {
            try { await dsp.SetDspAsync(dspSettings, token); }
            catch (NotSupportedException e) { dspSettings = new(); Report(e); }
        }
        await engine.SetVolumeAsync(Volume, Muted, token);
    }
    public Task ImportPathsAsync(IEnumerable<string> paths, bool play, CancellationToken token)
    {
        if (closing) return Task.CompletedTask;
        if (importCancellation is not null) { Error = "미디어를 여는 중입니다. 완료하거나 작업을 취소한 뒤 다시 시도하세요."; return Task.CompletedTask; }
        importCancellation = CancellationTokenSource.CreateLinkedTokenSource(token, lifetime.Token);
        importTask = ImportCoreAsync(paths.ToArray(), play, importCancellation);
        return importTask;
    }
    private async Task ImportCoreAsync(IEnumerable<string> paths, bool play, CancellationTokenSource cancellation)
    {
        try { await ImportActionAsync(paths, play, cancellation.Token); }
        finally { importCancellation = null; cancellation.Dispose(); }
    }
    private Task ImportActionAsync(IEnumerable<string> paths, bool play, CancellationToken token) => SafeAsync(async ct =>
    {
        IsBusy = true;
        try
        {
            var previous = Items.Count;
            var result = await importer.ImportAsync(paths, Items.ToArray(), new Progress<int>(n => Status = $"재생목록 읽는 중: {n}개"), ct);
            await repository.SavePlaylistAsync(result.Items, ct);
            Items.Clear(); foreach (var item in result.Items) Items.Add(item);
            OnPropertyChanged(nameof(FilteredItems));
            Status = $"{Items.Count}개 항목";
            if (result.Warnings.Count > 0) Error = string.Join(Environment.NewLine, result.Warnings.Take(5));
            if (play && Items.Count > 0) { SelectedItem = Items[Math.Min(previous, Items.Count - 1)]; await PlayEntryAsync(SelectedItem, ct); }
        }
        finally { IsBusy = false; }
    }, token);
    [RelayCommand(IncludeCancelCommand = true)]
    private Task OpenFilesAsync(CancellationToken token) => SafeAsync(async ct =>
    { var files = await picker.PickFilesAsync(ct); if (files.Count > 0) await ImportPathsAsync(files, true, ct); }, token);
    [RelayCommand(IncludeCancelCommand = true)]
    private Task OpenFolderAsync(CancellationToken token) => SafeAsync(async ct =>
    { var folder = await picker.PickFolderAsync(ct); if (folder is not null) await ImportPathsAsync([folder], true, ct); }, token);
    [RelayCommand]
    private Task PlaySelectedAsync(CancellationToken token) => SafeAsync(async ct =>
    { if (SelectedItem is not null) await PlayEntryAsync(SelectedItem, ct); }, token);
    private async Task SaveCurrentAsync(CancellationToken token)
    {
        if (current is not null) await repository.SavePositionAsync(current.Path,
            snapshot.State is PlaybackState.Ended or PlaybackState.Stopped ? 0 : Math.Max(0, snapshot.TimeMs), token);
    }
    private async Task PlayEntryAsync(MediaEntry entry, CancellationToken token)
    {
        await openGate.WaitAsync(token);
        try
        {
            seekCancellation?.Cancel(); await seekTask;
            SourceChanging?.Invoke();
            shortcutA = null;
            await SaveCurrentAsync(token);
            resumeMs = ResumePosition ? await repository.GetPositionAsync(entry.Path, token) : 0;
            current = entry; CurrentName = entry.Name; seenPlaying = false; handledEnd = false;
            snapshot = new(PlaybackState.Opening, 0, 0, false, SourcePath: entry.Path);
            State = PlaybackState.Opening; StateText = "여는 중"; Error = null;
            updating = true; PositionSeconds = 0; DurationSeconds = 0; updating = false;
            await engine.OpenAsync(entry.Path, token);
        }
        finally { openGate.Release(); }
    }
    [RelayCommand]
    private Task TogglePlayAsync(CancellationToken token) => SafeAsync(async ct =>
    {
        if (current is null) { if ((SelectedItem ?? Items.FirstOrDefault()) is { } item) await PlayEntryAsync(item, ct); }
        else if (State is PlaybackState.Ended or PlaybackState.Stopped or PlaybackState.Error) await PlayEntryAsync(current, ct);
        else await engine.TogglePauseAsync(ct);
    }, token);
    [RelayCommand]
    private Task StopAsync(CancellationToken token) => SafeAsync(async ct =>
    {
        seekCancellation?.Cancel(); resumeMs = 0;
        await engine.StopAsync(ct);
        snapshot = snapshot with { State = PlaybackState.Stopped, TimeMs = 0, CanSeek = false };
        ApplySnapshot(snapshot);
    }, token);
    [RelayCommand]
    private Task NextAsync(CancellationToken token) => MoveAsync(1, false, token);
    [RelayCommand]
    private Task PreviousAsync(CancellationToken token) => MoveAsync(-1, false, token);
    private Task MoveAsync(int delta, bool automatic, CancellationToken token) => SafeAsync(async ct =>
    {
        int index = current is null ? -1 : Items.ToList().FindIndex(x => x.Path == current.Path);
        int next = delta > 0 ? PlaylistService.NextIndex(Items.Count, index, Repeat, automatic) : index - 1;
        if (next < 0 && delta < 0 && Repeat == RepeatMode.All) next = Items.Count - 1;
        if (next >= 0 && next < Items.Count) { SelectedItem = Items[next]; await PlayEntryAsync(SelectedItem, ct); }
    }, token);
    [RelayCommand]
    private Task RemoveSelectedAsync(CancellationToken token) => SafeAsync(async ct =>
    {
        if (SelectedItem is null) return;
        var selected = SelectedItem;
        if (current?.Path == selected.Path) { SourceChanging?.Invoke(); await engine.StopAsync(ct); await SaveCurrentAsync(ct); current = null; }
        var next = Items.Where(x => x.Id != selected.Id).ToArray();
        await repository.SavePlaylistAsync(next, ct);
        Items.Remove(selected); OnPropertyChanged(nameof(FilteredItems));
    }, token);
    [RelayCommand]
    private Task MoveUpAsync(CancellationToken token) => ReorderAsync(-1, token);
    [RelayCommand]
    private Task MoveDownAsync(CancellationToken token) => ReorderAsync(1, token);
    private Task ReorderAsync(int delta, CancellationToken token) => SafeAsync(async ct =>
    {
        if (SelectedItem is null) return;
        int index = Items.IndexOf(SelectedItem), target = index + delta;
        if (target < 0 || target >= Items.Count) return;
        var next = Items.ToList(); var item = next[index]; next.RemoveAt(index); next.Insert(target, item);
        await repository.SavePlaylistAsync(next, ct); Items.Move(index, target); OnPropertyChanged(nameof(FilteredItems));
    }, token);
    [RelayCommand] private void ToggleMute() => Muted = !Muted;
    [RelayCommand] private void ToggleTheme() => DarkTheme = !DarkTheme;
    [RelayCommand] private void ToggleFullScreen() => FullScreen = !FullScreen;
    [RelayCommand] private void CycleRepeat() => Repeat = (RepeatMode)(((int)Repeat + 1) % 3);
    [RelayCommand] private void DismissError() => Error = null;
    public void CancelOperations()
    {
        OpenFilesCommand.Cancel(); OpenFolderCommand.Cancel(); PlaySelectedCommand.Cancel();
        NextCommand.Cancel(); PreviousCommand.Cancel(); TogglePlayCommand.Cancel();
        importCancellation?.Cancel(); seekCancellation?.Cancel();
    }
    partial void OnSearchChanged(string value) => OnPropertyChanged(nameof(FilteredItems));
    partial void OnPositionSecondsChanged(double value)
    {
        OnPropertyChanged(nameof(TimeText));
        if (!updating && initialized && CanSeek && double.IsFinite(value))
        {
            resumeMs = 0;
            seekCancellation?.Cancel();
            seekCancellation?.Dispose();
            var cancellation = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            seekCancellation = cancellation;
            seekTask = SafeAsync(async ct => { await Task.Delay(120, ct); await engine.SeekAsync((long)(value * 1000), ct); }, cancellation.Token);
        }
    }
    partial void OnDurationSecondsChanged(double value) => OnPropertyChanged(nameof(TimeText));
    partial void OnVolumeChanged(int value) { ApplyAudio(); QueueSettings(); }
    partial void OnMutedChanged(bool value) { ApplyAudio(); QueueSettings(); }
    partial void OnDarkThemeChanged(bool value) => QueueSettings();
    partial void OnAutoNextChanged(bool value) => QueueSettings();
    partial void OnResumePositionChanged(bool value) => QueueSettings();
    partial void OnSeekStepSecondsChanged(int value) => QueueSettings();
    partial void OnAlwaysOnTopChanged(bool value) => QueueSettings();
    partial void OnPlaylistVisibleChanged(bool value) => QueueSettings();
    partial void OnRepeatChanged(RepeatMode value) => QueueSettings();
    private void ApplyAudio()
    {
        if (initialized && !closing && !applyingPreferences) audioTask = SafeAsync(ct => engine.SetVolumeAsync(Volume, Muted, ct), lifetime.Token);
    }
    private PlayerSettings Settings() => new()
    {
        Dsp = dspSettings,
        Volume = Volume,
        Muted = Muted,
        DarkTheme = DarkTheme,
        AutoNext = AutoNext,
        ResumePosition = ResumePosition,
        Repeat = Repeat,
        WindowWidth = WindowWidth,
        WindowHeight = WindowHeight,
        RatePresets = RatePresets,
        SeekStepSeconds = SeekStepSeconds,
        AlwaysOnTop = AlwaysOnTop,
        PlaylistVisible = PlaylistVisible
    };
    private void QueueSettings()
    {
        if (!initialized || closing || applyingPreferences) return;
        settingsCancellation?.Cancel();
        settingsCancellation?.Dispose();
        settingsCancellation = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        var value = Settings(); var token = settingsCancellation.Token;
        settingsTask = SafeAsync(async ct => { await Task.Delay(300, ct); await settingsStore.SaveAsync(value, ct); }, token);
    }
    private void EngineChanged(object? sender, PlaybackSnapshot value) => dispatcher.Post(() => ApplySnapshot(value));
    private void ApplySnapshot(PlaybackSnapshot value)
    {
        if (closing || relinking || current is null || !string.Equals(current.Path, value.SourcePath, StringComparison.OrdinalIgnoreCase)) return;
        snapshot = value; State = value.State; CanSeek = value.CanSeek;
        OnPropertyChanged(nameof(RateText));
        StateText = value.State switch
        {
            PlaybackState.Playing => "재생 중",
            PlaybackState.Paused => "일시정지",
            PlaybackState.Ended => "재생 완료",
            PlaybackState.Error => "재생 오류",
            PlaybackState.Stopped => "정지",
            PlaybackState.Opening => "여는 중",
            _ => "준비"
        };
        updating = true;
        if (seekTask.IsCompleted) PositionSeconds = value.TimeMs / 1000.0;
        DurationSeconds = value.DurationMs / 1000.0;
        updating = false;
        if (value.Error is not null) Error = value.Error;
        Status = $"영상 {Math.Max(0, value.VideoTrackCount)} · 오디오 {Math.Max(0, value.AudioTrackCount)} · 소리 디코딩 {value.DecodedAudio} · 오디오 출력 {value.PlayedAudioBuffers} · 출력 프레임 {value.DisplayedPictures}";
        if (value.State == PlaybackState.Playing)
        {
            seenPlaying = true;
            if (resumeMs > 0 && value.CanSeek && value.DurationMs > 0)
            {
                var resume = Math.Min(resumeMs, Math.Max(0, value.DurationMs - 1000)); resumeMs = 0;
                seekTask = SafeAsync(ct => engine.SeekAsync(resume, ct), lifetime.Token);
            }
            if (DateTime.UtcNow - lastHistory > TimeSpan.FromSeconds(5) && historyTask.IsCompleted)
            { lastHistory = DateTime.UtcNow; historyTask = SafeAsync(SaveCurrentAsync, lifetime.Token); }
        }
        if (value.State == PlaybackState.Ended && value.Loop is null && seenPlaying && !handledEnd)
        {
            handledEnd = true;
            historyTask = SafeAsync(async ct => { await SaveCurrentAsync(ct); if (AutoNext || Repeat == RepeatMode.One) await MoveAsync(1, true, ct); }, lifetime.Token);
        }
    }
    private async Task SafeAsync(Func<CancellationToken, Task> action, CancellationToken token)
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(token, lifetime.Token);
        try { await action(linked.Token); }
        catch (OperationCanceledException) when (linked.IsCancellationRequested) { log.Info("Operation cancelled"); }
        catch (Exception e) { Report(e); }
    }
    private void Report(Exception e) { log.Error(e, "Player operation failed"); dispatcher.Post(() => Error = e.Message); }
    public async Task ShutdownAsync()
    {
        closing = true; CancelOperations(); settingsCancellation?.Cancel();
        lifetime.Cancel(); engine.Changed -= EngineChanged;
        await Task.WhenAll(importTask, seekTask, settingsTask, audioTask, historyTask,
            OpenFilesCommand.ExecutionTask ?? Task.CompletedTask, OpenFolderCommand.ExecutionTask ?? Task.CompletedTask,
            PlaySelectedCommand.ExecutionTask ?? Task.CompletedTask, TogglePlayCommand.ExecutionTask ?? Task.CompletedTask,
            StopCommand.ExecutionTask ?? Task.CompletedTask, NextCommand.ExecutionTask ?? Task.CompletedTask,
            PreviousCommand.ExecutionTask ?? Task.CompletedTask, RemoveSelectedCommand.ExecutionTask ?? Task.CompletedTask,
            MoveUpCommand.ExecutionTask ?? Task.CompletedTask, MoveDownCommand.ExecutionTask ?? Task.CompletedTask);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        await SaveCurrentAsync(timeout.Token);
        await settingsStore.SaveAsync(Settings(), timeout.Token);
        await engine.StopAsync(timeout.Token);
        seekCancellation?.Dispose(); settingsCancellation?.Dispose(); lifetime.Dispose();
    }
}
