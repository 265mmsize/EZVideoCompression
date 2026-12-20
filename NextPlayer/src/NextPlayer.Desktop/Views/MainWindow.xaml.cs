using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using NextPlayer.Contracts;
using NextPlayer.Desktop.ViewModels;
using NextPlayer.Infrastructure.Playback;
using NextPlayer.Domain.Models;

namespace NextPlayer.Desktop.Views;

public partial class MainWindow : Window
{
    private readonly MainViewModel vm;
    private readonly VlcPlaybackEngine engine;
    private readonly IAppLog log;
    private readonly CancellationTokenSource lifetime = new();
    private bool closed;
    private bool closing;
    private WindowState previousState;
    private readonly AdvancedServices advanced;
    private AdvancedWindow? controls;
    private PreferencesWindow? preferences;
    private PreferencesViewModel? preferencesModel;
    public MainWindow(MainViewModel vm, VlcPlaybackEngine engine, IAppLog log, AdvancedServices advanced)
    {
        this.vm = vm; this.engine = engine; this.log = log; this.advanced = advanced;
        InitializeComponent(); DataContext = vm; Video.MediaPlayer = engine.Player;
        InitializeFullscreenChrome();
        InitializeDualCaptions();
        vm.PropertyChanged += ViewModelChanged;
        vm.SourceChanging += CloseAdvanced;
    }
    private void CloseAdvanced() { controls?.Close(); controls = null; }
    public void ShowHostPreferences() => Dispatcher.BeginInvoke(() => OnPreferences(this,new RoutedEventArgs()));
    public void ShowHostAdvanced() => OnAdvanced(this,new RoutedEventArgs());
    private async void OnPreferences(object sender,RoutedEventArgs e)
    {
        if (preferences is not null) { preferences.Activate(); return; }
        var model = new PreferencesViewModel(vm); preferencesModel = model;
        try { preferences = new PreferencesWindow(model) { Owner = this }; preferences.ShowDialog(); }
        finally { await model.DisposeAsync(); preferences = null; preferencesModel = null; }
    }
    private void OnAdvanced(object sender, RoutedEventArgs e)
    {
        if (vm.CurrentPath is null) { vm.Error = "미디어를 먼저 여세요."; return; }
        if (controls is not null) { controls.Activate(); return; }
        controls = new AdvancedWindow(vm, advanced, log) { Owner = this };
        controls.Closed += (_, _) => controls = null;
        controls.Show();
    }
    public async Task InitializeAsync(IReadOnlyList<string> paths)
    {
        await vm.InitializeAsync(lifetime.Token); ApplyTheme();
        if (paths.Count > 0) await vm.ImportPathsAsync(paths, true, lifetime.Token);
    }
    private void ViewModelChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (e.PropertyName == nameof(vm.DarkTheme)) ApplyTheme();
        if (e.PropertyName == nameof(vm.FullScreen))
        {
            ApplyFullscreen();
        }
        if (e.PropertyName == nameof(vm.Error) && vm.Error is not null) ShowFullscreenChrome();
        if (e.PropertyName == nameof(vm.State) && vm.State is PlaybackState.Empty or PlaybackState.Opening or PlaybackState.Stopped or PlaybackState.Ended or PlaybackState.Error) ClearDualCaptions();
    }
    private void ApplyTheme() => System.Windows.Application.Current.Resources.MergedDictionaries[0] = new ResourceDictionary { Source = new Uri($"Themes/{(vm.DarkTheme ? "Dark" : "Light")}.xaml", UriKind.Relative) };
    private async void OnClosing(object? sender, CancelEventArgs e)
    {
        if (closed) return;
        e.Cancel = true;
        if (closing) return;
        closing = true; chromeTimer.Stop(); chromeTimer.Tick -= OnChromeTick; IsEnabled = false; lifetime.Cancel();
        if(vm.FullScreen) { PlaylistPanel.Visibility=Visibility.Collapsed; vm.PlaylistVisible=previousPlaylistVisible; }
        vm.WindowWidth = Math.Clamp(WindowState == WindowState.Normal ? ActualWidth : RestoreBounds.Width, 640, 7680);
        vm.WindowHeight = Math.Clamp(WindowState == WindowState.Normal ? ActualHeight : RestoreBounds.Height, 480, 4320);
        var pendingControls = controls; CloseAdvanced();
        try { await ((App)System.Windows.Application.Current).StopBridgeAsync(); if (preferencesModel is not null) await preferencesModel.DisposeAsync(); preferences?.Close(); if (pendingControls is not null) await pendingControls.Completion; await vm.ShutdownAsync(); }
        catch (Exception ex) { log.Error(ex, "Shutdown/save failed"); MessageBox.Show(this, ex.Message, "설정 저장 또는 종료 오류"); }
        try { Video.MediaPlayer = null; Video.Dispose(); await engine.DisposeAsync(); await ((App)System.Windows.Application.Current).ReleaseServicesAsync(); }
        catch (Exception ex) { log.Error(ex, "Media cleanup failed"); }
        vm.PropertyChanged -= ViewModelChanged; vm.SourceChanging -= ClearDualCaptions; lifetime.Dispose(); closed = true; Close();
    }
    private async void OnDrop(object sender, DragEventArgs e)
    {
        if (e.Data.GetData(DataFormats.FileDrop) is string[] paths) { e.Handled = true; await vm.ImportPathsAsync(paths, true, lifetime.Token); }
    }
    private void OnDragOver(object sender, DragEventArgs e) { e.Effects = e.Data.GetDataPresent(DataFormats.FileDrop) ? DragDropEffects.Copy : DragDropEffects.None; e.Handled = true; }
    private void OnPlaylistDoubleClick(object sender, MouseButtonEventArgs e) => vm.PlaySelectedCommand.Execute(null);
    private void OnVideoMouseDown(object sender, MouseButtonEventArgs e) { if (e.ChangedButton == MouseButton.Left && e.ClickCount == 2) vm.ToggleFullScreenCommand.Execute(null); }
    private void OnVideoWheel(object sender, MouseWheelEventArgs e) { vm.Volume = Math.Clamp(vm.Volume + Math.Sign(e.Delta) * 5, 0, 100); e.Handled = true; }
    private void OnCancel(object sender, RoutedEventArgs e) => vm.CancelOperations();
    private async void OnKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Handled || ReferenceEquals(lastKeyEvent,e)) return;
        lastKeyEvent = e;
        ShowFullscreenChrome();
        if (e.Key == Key.F5) { OnPreferences(this,new RoutedEventArgs()); e.Handled = true; return; }
        if (e.Key == Key.F6) { vm.TogglePlaylistCommand.Execute(null); e.Handled = true; return; }
        if (e.Key == Key.F7) { OnAdvanced(this,new RoutedEventArgs()); e.Handled = true; return; }
        if (e.Key == Key.F11) { vm.ToggleFullScreenCommand.Execute(null); e.Handled = true; return; }
        if (e.Key == Key.Escape && vm.FullScreen) { vm.FullScreen = false; e.Handled = true; return; }
        if (Keyboard.Modifiers.HasFlag(ModifierKeys.Control) && e.Key == Key.O)
        { if (Keyboard.Modifiers.HasFlag(ModifierKeys.Shift)) vm.OpenFolderCommand.Execute(null); else vm.OpenFilesCommand.Execute(null); e.Handled = true; return; }
        if (e.OriginalSource is TextBox) return;
        if (e.Key is Key.Left or Key.Right && Keyboard.Modifiers is ModifierKeys.Control or ModifierKeys.Shift)
        { vm.JumpRelative((e.Key == Key.Left ? -1 : 1) * (Keyboard.Modifiers == ModifierKeys.Control ? 30 : 60)); e.Handled = true; return; }
        if (Keyboard.Modifiers == ModifierKeys.Control && e.Key == Key.B) { await vm.AddQuickBookmarkAsync(advanced.Bookmarks); e.Handled = true; return; }
        if (Keyboard.Modifiers == ModifierKeys.Control && e.Key == Key.OemOpenBrackets) { await vm.DisableLoopAsync(); e.Handled = true; return; }
        if (Keyboard.Modifiers != ModifierKeys.None && Keyboard.Modifiers != ModifierKeys.Shift) return;
        switch (e.Key)
        {
            case Key.G: OnAdvanced(this, new RoutedEventArgs()); break;
            case Key.Enter: vm.ToggleFullScreenCommand.Execute(null); break;
            case Key.X: await vm.AdjustRateAsync(-1); break;
            case Key.C: await vm.AdjustRateAsync(1); break;
            case Key.Z: await vm.ResetRateAsync(); break;
            case Key.D: case Key.F: OnAdvanced(this,new RoutedEventArgs()); controls?.NavigateFrames(e.Key == Key.D ? -1 : 1); break;
            case Key.OemPipe: await vm.DisableLoopAsync(); break;
            case Key.Add: case Key.OemPlus: await vm.AdjustRateAsync(1); break;
            case Key.Subtract: case Key.OemMinus: await vm.AdjustRateAsync(-1); break;
            case Key.OemOpenBrackets: vm.MarkLoopStart(); break;
            case Key.OemCloseBrackets: await vm.MarkLoopEndAsync(); break;
            case Key.OemComma: case Key.OemPeriod: OnAdvanced(this,new RoutedEventArgs()); controls?.NavigateFrames(e.Key == Key.OemComma ? -1 : 1); break;
            case Key.Space: vm.TogglePlayCommand.Execute(null); break;
            case Key.Left: vm.JumpRelative(-vm.SeekStepSeconds); break;
            case Key.Right: vm.JumpRelative(vm.SeekStepSeconds); break;
            case Key.Up: vm.Volume = Math.Min(100, vm.Volume + 5); break;
            case Key.Down: vm.Volume = Math.Max(0, vm.Volume - 5); break;
            case Key.M: vm.ToggleMuteCommand.Execute(null); break;
            case Key.PageDown: vm.NextCommand.Execute(null); break;
            case Key.PageUp: vm.PreviousCommand.Execute(null); break;
            default: return;
        }
        e.Handled = true;
    }
}
