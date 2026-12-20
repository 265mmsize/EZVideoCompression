using System.IO;
using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Automation;
using Microsoft.Win32;
using NextPlayer.Contracts;
using NextPlayer.Domain.Models;
using NextPlayer.Desktop.ViewModels;

namespace NextPlayer.Desktop.Views;

/// <summary>Each window owns a source snapshot, cancellation scope, and analysis session.</summary>
public sealed class AdvancedWindow : Window
{
    private readonly MainViewModel player;
    private readonly AdvancedServices services;
    private readonly IAppLog log;
    private readonly string path;
    private readonly CancellationTokenSource lifetime = new();
    private readonly List<Task> work = [];
    private readonly TextBlock status = new() { TextWrapping = TextWrapping.Wrap, Margin = new Thickness(8) };
    private readonly TabControl tabs = new();
    private readonly TextBox rate = Input("1.0"), presets = Input("0.5,1,1.5,2"), time = Input("00:00:00.000"), a = Input("0"), b = Input("5"), name = Input("북마크"), delay = Input("0");
    private readonly ListBox bookmarks = new() { DisplayMemberPath = "Display", Height = 180 }, cues = new() { DisplayMemberPath = "Display", Height = 180 }, chapters = new() { DisplayMemberPath = "Name", Height = 100 };
    private readonly ComboBox audio = new() { DisplayMemberPath = "Name", MinWidth = 260 }, subtitles = new() { DisplayMemberPath = "Name", MinWidth = 260 };
    private readonly TextBox details = new() { IsReadOnly = true, AcceptsReturn = true, TextWrapping = TextWrapping.Wrap, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Height = 320 };
    private readonly TextBox frameNumber = Input("1"), frameTime = Input("0");
    private readonly TextBlock frameLabel = new() { TextWrapping = TextWrapping.Wrap };
    private readonly Image preview = new() { Height = 280, Stretch = Stretch.Uniform };
    private readonly TaskCompletionSource completion = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly FrameAnalysisViewModel analysis;
    private bool running, closed;
    public Task Completion => completion.Task;
    public AdvancedWindow(MainViewModel player, AdvancedServices services, IAppLog log)
    {
        this.player = player; this.services = services; this.log = log; path = player.CurrentPath!;
        analysis = new FrameAnalysisViewModel(services.Frames);
        frameNumber.SetBinding(TextBox.TextProperty,new System.Windows.Data.Binding(nameof(analysis.FrameNumber)) { Source = analysis, Mode = System.Windows.Data.BindingMode.TwoWay, UpdateSourceTrigger = System.Windows.Data.UpdateSourceTrigger.PropertyChanged });
        frameTime.SetBinding(TextBox.TextProperty,new System.Windows.Data.Binding(nameof(analysis.FrameTime)) { Source = analysis, Mode = System.Windows.Data.BindingMode.TwoWay, UpdateSourceTrigger = System.Windows.Data.UpdateSourceTrigger.PropertyChanged });
        frameLabel.SetBinding(TextBlock.TextProperty,new System.Windows.Data.Binding(nameof(analysis.Label)) { Source = analysis });
        analysis.PropertyChanged += (_, e) => { if (e.PropertyName == nameof(analysis.Png) && analysis.Png is { } bytes) { using var stream = new MemoryStream(bytes); var bitmap = new BitmapImage(); bitmap.BeginInit(); bitmap.CacheOption = BitmapCacheOption.OnLoad; bitmap.StreamSource = stream; bitmap.EndInit(); bitmap.Freeze(); preview.Source = bitmap; } };
        AutomationProperties.SetAutomationId(this,"AdvancedWindow"); AutomationProperties.SetAutomationId(status,"AdvancedStatus");
        AutomationProperties.SetAutomationId(frameLabel,"FrameLabel"); AutomationProperties.SetAutomationId(details,"MediaDetails");
        AutomationProperties.SetAutomationId(bookmarks,"Bookmarks"); AutomationProperties.SetAutomationId(cues,"SubtitleCues");
        foreach (var entry in new (TextBox Box,string Id)[] {(rate,"RateInput"),(presets,"PresetsInput"),(time,"TimeInput"),(a,"LoopA"),(b,"LoopB"),(name,"BookmarkName"),(delay,"SubtitleDelayInput"),(frameNumber,"FrameInput")}) AutomationProperties.SetAutomationId(entry.Box,entry.Id);
        rate.Text = player.RateText.TrimEnd('x');
        Title = "고급 제어 — " + Path.GetFileName(path); Width = 820; Height = 720; MinWidth = 640; MinHeight = 540;
        SetResourceReference(BackgroundProperty,"PageBrush"); SetResourceReference(ForegroundProperty,"TextBrush"); tabs.SetResourceReference(Control.BackgroundProperty,"PageBrush");
        foreach (var choice in new[] {audio,subtitles}) { choice.Foreground = Brushes.Black; choice.Background = Brushes.White; }
        var root = new DockPanel { Margin = new Thickness(12) };
        DockPanel.SetDock(status, Dock.Bottom); root.Children.Add(status); root.Children.Add(tabs); Content = root;
        var playback = Page("재생 / 구간");
        var presetChoices = new ComboBox { ItemsSource = player.RatePresets, MinWidth = 120, SelectedIndex = 0 };
        Row(playback,"저장된 배속",presetChoices,Button("프리셋 적용","ApplyPreset",async ct => { var value = (double)presetChoices.SelectedItem; await services.Playback.SetRateAsync(value,ct); rate.Text = value.ToString(CultureInfo.InvariantCulture); status.Text = $"요청 배속 {value:0.0}x"; }));
        Row(playback, "배속 0.1–4.0 (0.1 단위)", rate, Button("적용", "ApplyRate", async ct => { var value = PlaybackValues.Rate(double.Parse(rate.Text, CultureInfo.InvariantCulture)); await services.Playback.SetRateAsync(value, ct); status.Text = $"요청 배속 {value:0.0}x (프로토콜에 따라 실제 속도는 다를 수 있음)"; }));
        Row(playback, "사용자 프리셋 (쉼표 구분)", presets, Button("저장", "SaveRatePresets", async ct => {
            var values = presets.Text.Split(',').Select(x => PlaybackValues.Rate(double.Parse(x, CultureInfo.InvariantCulture))).Distinct().ToArray();
            if (values.Length is < 1 or > 12) throw new ArgumentException("프리셋은 1–12개입니다.");
            await player.SaveRatePresetsAsync(values, ct); presetChoices.ItemsSource = values; presetChoices.SelectedIndex = 0; status.Text = "프리셋 저장 완료";
        }));
        Row(playback, "시간 (초 또는 HH:MM:SS.mmm)", time, Button("이동", "GoToTime", ct => Seek(PlaybackValues.ParseTime(time.Text), ct)));
        Row(playback, "A", a, Button("현재 위치 A", "MarkA", ct => { a.Text = PlaybackValues.Time((long)(player.PositionSeconds * 1000)); return Task.CompletedTask; }));
        Row(playback, "B", b, Button("현재 위치 B", "MarkB", ct => { b.Text = PlaybackValues.Time((long)(player.PositionSeconds * 1000)); return Task.CompletedTask; }));
        Row(playback, "A-B 반복", Button("설정", "EnableLoop", async ct => { await services.Playback.SetLoopAsync(LoopRange.Validate(PlaybackValues.ParseTime(a.Text), PlaybackValues.ParseTime(b.Text), (long)(player.DurationSeconds * 1000)), ct); status.Text = "A-B 반복 중 · 시간 탐색 기반, 프레임 단위 반복 아님"; }), Button("해제", "DisableLoop", async ct => { await services.Playback.SetLoopAsync(null, ct); status.Text = "A-B 반복 해제"; }));
        var marks = Page("북마크"); marks.Children.Add(bookmarks);
        Row(marks, "이름", name, Button("추가", "AddBookmark", async ct => { await services.Bookmarks.AddBookmarkAsync(path, (long)(player.PositionSeconds * 1000), name.Text, ct); await LoadBookmarks(ct); }));
        Row(marks, "선택 항목", Button("이동", "JumpBookmark", ct => Seek(SelectedBookmark().TimeMs, ct)), Button("이름 변경", "RenameBookmark", async ct => { await services.Bookmarks.RenameBookmarkAsync(SelectedBookmark().Id, name.Text, ct); await LoadBookmarks(ct); }), Button("삭제", "DeleteBookmark", async ct => { await services.Bookmarks.DeleteBookmarkAsync(SelectedBookmark().Id, ct); await LoadBookmarks(ct); }));
        Row(marks, "시간 순서", Button("이전", "PreviousBookmark", ct => NavigateBookmark(-1, ct)), Button("다음", "NextBookmark", ct => NavigateBookmark(1, ct)));
        Row(marks, "파일 이동 후", Button("북마크 파일 재연결", "RelinkMedia", async ct => {
            var dialog = new OpenFileDialog { Title = "같은 미디어의 이동된 파일 선택" }; if (dialog.ShowDialog(this) != true) return;
            await player.RelinkAdvancedAsync(path, dialog.FileName, services.Bookmarks, ct); Close();
        }));
        var sub = Page("오디오 / 자막");
        Row(sub, "오디오", audio, Button("선택", "SelectAudio", ct => services.Playback.SelectAudioAsync((audio.SelectedItem as PlaybackTrack ?? throw new InvalidOperationException("트랙을 선택하세요.")).Id, ct)));
        Row(sub, "자막", subtitles, Button("선택 / 끄기", "SelectSubtitle", ct => services.Playback.SelectSubtitleAsync((subtitles.SelectedItem as PlaybackTrack ?? throw new InvalidOperationException("트랙을 선택하세요.")).Id, ct)));
        Row(sub, "외부 자막", Button("파일 열기", "OpenSubtitle", async ct => { var source = player.CurrentPath; var dialog = Services.SubtitleFileDialog.Create(source); if (dialog.ShowDialog(this) == true) { ct.ThrowIfCancellationRequested(); if (source != player.CurrentPath) throw new InvalidOperationException("재생 영상이 변경되어 자막을 적용하지 않았습니다."); await LoadSubtitle(dialog.FileName, ct); } }), Button("같은 이름 자막", "FindSubtitle", async ct => { var files = services.Subtitles.FindFor(path); if (files.Count == 0) throw new FileNotFoundException("같은 이름의 자막이 없습니다."); await LoadSubtitle(files[0], ct); }));
        Row(sub, "자막 싱크 ms (+ 늦게)", delay, Button("적용", "SubtitleDelay", ct => services.Playback.SetSubtitleDelayAsync(long.Parse(delay.Text, CultureInfo.InvariantCulture), ct)), Button("트랙 새로고침", "RefreshTracks", RefreshTracks));
        sub.Children.Add(cues);
        Row(sub, "선택 자막 구간", Button("이동", "JumpSubtitle", ct => Seek(SelectedCue().StartMs + long.Parse(delay.Text, CultureInfo.InvariantCulture), ct)), Button("반복", "RepeatSubtitle", ct => { var cue = SelectedCue(); long offset = long.Parse(delay.Text, CultureInfo.InvariantCulture); return services.Playback.SetLoopAsync(LoopRange.Validate(cue.StartMs + offset, cue.EndMs + offset, (long)(player.DurationSeconds * 1000)), ct); }));
        var info = Page("미디어 정보"); info.Children.Add(Button("정보 / 챕터 읽기", "ReadMediaInfo", async ct => { var media = await services.Inspector.InspectAsync(path, ct); details.Text = media.Details; chapters.ItemsSource = media.Chapters; })); info.Children.Add(details); info.Children.Add(chapters);
        info.Children.Add(Button("선택 챕터 이동", "JumpChapter", ct => Seek((chapters.SelectedItem as ChapterPoint ?? throw new InvalidOperationException("챕터를 선택하세요.")).StartMs, ct)));
        var frames = Page("정밀 프레임 분석");
        frames.Children.Add(new TextBlock { Text = "전체 프레임 인덱스를 읽습니다. 긴 영상은 시간이 걸릴 수 있습니다. 분석 중 기본 재생은 일시정지됩니다.", TextWrapping = TextWrapping.Wrap });
        frames.Children.Add(Button("분석 시작", "StartFrameAnalysis", InitializeFrames));
        frames.Children.Add(preview); frames.Children.Add(frameLabel);
        Row(frames, "프레임 번호 (1부터)", frameNumber, Button("이동", "GoToFrame", analysis.GoToFrameAsync));
        Row(frames, "분석 시간", frameTime, Button("이동", "GoToFrameTime", analysis.GoToTimeAsync));
        Row(frames, "탐색", Button("이전 프레임", "PreviousFrame", ct => Step(-1, false, ct)), Button("다음 프레임", "NextFrame", ct => Step(1, false, ct)), Button("이전 키프레임", "PreviousKeyframe", ct => Step(-1, true, ct)), Button("다음 키프레임", "NextKeyframe", ct => Step(1, true, ct)));
        frames.Children.Add(new TextBlock { Text = "미리보기 최대 960×540 · 원본을 처음부터 디코딩하여 순번으로 선택 · 기본 재생의 시간 탐색과 별개", TextWrapping = TextWrapping.Wrap });
        Loaded += async (_, _) => { await Task.WhenAll(work); if (!closed) Start(async ct => { presets.Text = string.Join(',', player.RatePresets.Select(x => x.ToString(CultureInfo.InvariantCulture))); await LoadBookmarks(ct); await RefreshTracks(ct); }); };
        PreviewKeyDown += (_, e) => { if (e.Key == System.Windows.Input.Key.Escape) { Close(); e.Handled = true; return; } if (e.OriginalSource is TextBox) return; if (e.Key is System.Windows.Input.Key.OemComma or System.Windows.Input.Key.OemPeriod) { NavigateFrames(e.Key == System.Windows.Input.Key.OemComma ? -1 : 1); e.Handled = true; } };
        Closed += async (_, _) => { closed = true; lifetime.Cancel(); try { await Task.WhenAll(work); await analysis.DisposeAsync(); } catch (Exception e) { log.Error(e,"Advanced window cleanup failed"); } finally { lifetime.Dispose(); completion.TrySetResult(); } };
    }
    private static TextBox Input(string text) => new() { Text = text, MinWidth = 120, Margin = new Thickness(4), VerticalContentAlignment = VerticalAlignment.Center };
    private StackPanel Page(string title) { var panel = new StackPanel { Margin = new Thickness(8) }; panel.SetResourceReference(Panel.BackgroundProperty,"PageBrush"); tabs.Items.Add(new TabItem { Header = new TextBlock { Text = title, Foreground = Brushes.Black }, Content = new ScrollViewer { Content = panel, VerticalScrollBarVisibility = ScrollBarVisibility.Auto } }); return panel; }
    private static void Row(Panel parent, string label, params UIElement[] controls) { var row = new WrapPanel { Margin = new Thickness(0,5,0,5) }; row.Children.Add(new TextBlock { Text = label, Margin = new Thickness(4), VerticalAlignment = VerticalAlignment.Center }); foreach (var control in controls) row.Children.Add(control); parent.Children.Add(row); }
    private Button Button(string label, string id, Func<CancellationToken,Task> action) { var button = new Button { Content = label, Margin = new Thickness(4), Padding = new Thickness(8,4,8,4) }; AutomationProperties.SetAutomationId(button,id); button.Click += (_, _) => Start(action); return button; }
    private void Start(Func<CancellationToken,Task> action) { if (closed || running) return; work.RemoveAll(x => x.IsCompleted); work.Add(Run(action)); }
    private async Task Run(Func<CancellationToken,Task> action) { running = true; tabs.IsEnabled = false; status.Text = "처리 중…"; try { await action(lifetime.Token); if (status.Text == "처리 중…") status.Text = "완료"; } catch (OperationCanceledException) when (lifetime.IsCancellationRequested) { } catch (Exception e) { log.Error(e,"Advanced control failed"); status.Text = "오류: " + e.Message; } finally { running = false; if (!closed) tabs.IsEnabled = true; } }
    private Task Seek(long ms, CancellationToken ct) { if (ms < 0 || ms > player.DurationSeconds * 1000) throw new ArgumentOutOfRangeException(nameof(ms)); return player.SeekAdvancedAsync(ms,ct); }
    private Bookmark SelectedBookmark() => bookmarks.SelectedItem as Bookmark ?? throw new InvalidOperationException("북마크를 선택하세요.");
    private SubtitleCue SelectedCue() => cues.SelectedItem as SubtitleCue ?? throw new InvalidOperationException("외부 자막 구간을 선택하세요.");
    private async Task LoadBookmarks(CancellationToken ct) => bookmarks.ItemsSource = await services.Bookmarks.ListBookmarksAsync(path, ct);
    private async Task NavigateBookmark(int direction, CancellationToken ct) { var entries = await services.Bookmarks.ListBookmarksAsync(path,ct); var current = player.PositionSeconds * 1000; var target = direction > 0 ? entries.FirstOrDefault(x => x.TimeMs > current + 100) : entries.LastOrDefault(x => x.TimeMs < current - 100); if (target is null) throw new InvalidOperationException("해당 방향에 북마크가 없습니다."); await Seek(target.TimeMs,ct); }
    private async Task RefreshTracks(CancellationToken ct) { var tracks = await services.Playback.GetChoicesAsync(ct); audio.ItemsSource = tracks.Audio; subtitles.ItemsSource = tracks.Subtitles; audio.SelectedItem = tracks.Audio.FirstOrDefault(x => x.Id == tracks.AudioId); subtitles.SelectedItem = tracks.Subtitles.FirstOrDefault(x => x.Id == tracks.SubtitleId); }
    private async Task LoadSubtitle(string file, CancellationToken ct) { var source = player.CurrentPath ?? throw new InvalidOperationException("재생 중인 영상이 없습니다."); var document = await services.Subtitles.ReadAsync(file,ct); await services.Playback.LoadSubtitleForMediaAsync(source,document.PlaybackPath ?? file,ct); if (source != player.CurrentPath) return; cues.ItemsSource = document.Cues; status.Text = $"{document.Format.ToUpperInvariant()} / {document.Encoding} / {document.Cues.Count} 구간"; await Task.Delay(200,ct); await RefreshTracks(ct); }
    private async Task InitializeFrames(CancellationToken ct) { await services.Playback.SetPausedAsync(true,ct); await analysis.OpenAsync(path,player.PositionSeconds,new Progress<AnalysisProgress>(p => { if (!closed) status.Text = $"프레임 인덱스: {p.Frames:N0}"; }),ct); }
    public void NavigateFrames(int direction) { tabs.SelectedIndex = tabs.Items.Count-1; if (running) return; Start(async ct => { if (!analysis.IsOpen) await InitializeFrames(ct); await Step(direction,false,ct); }); }
    private Task Step(int direction, bool key, CancellationToken ct) => analysis.StepAsync(direction,key,ct);
}
