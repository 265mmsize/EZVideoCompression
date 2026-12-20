using NextPlayer.Application.Services;
using NextPlayer.Contracts;
using NextPlayer.Desktop.ViewModels;
using NextPlayer.Domain.Models;
using Xunit;
namespace NextPlayer.UnitTests;

public sealed class ViewModelTests
{
    [Fact]
    public void PreferencesBodyTextFollowsBothThemesAcrossEveryCategory()
    {
        Exception? failure = null;
        var thread = new Thread(() =>
        {
            System.Windows.Window? window = null;
            try
            {
                var player = new MainViewModel(new FakeEngine(),new PlaylistService(),new FakeRepository(),new FakeStore(),new FakePicker([]),new ImmediateDispatcher(),new FakeLog());
                var draft = new PreferencesViewModel(player);
                window = new NextPlayer.Desktop.Views.PreferencesWindow(draft) { Left = -10000, Top = -10000, ShowInTaskbar = false, WindowStartupLocation = System.Windows.WindowStartupLocation.Manual };
                var themes = window.Resources.MergedDictionaries;
                themes.Add(new System.Windows.ResourceDictionary { Source = new Uri("/HongsPlayer;component/Themes/Controls.xaml",UriKind.Relative) });
                window.Show();
                var tabs = FindVisual<System.Windows.Controls.TabControl>(window)!;
                foreach (var theme in new[] { "Dark", "Light" })
                {
                    var dictionary = new System.Windows.ResourceDictionary { Source = new Uri($"/HongsPlayer;component/Themes/{theme}.xaml",UriKind.Relative) };
                    themes.Add(dictionary);
                    var expected = ((System.Windows.Media.SolidColorBrush)dictionary["TextBrush"]).Color;
                    foreach (System.Windows.Controls.TabItem tab in tabs.Items)
                    {
                        tabs.SelectedItem = tab;
                        window.UpdateLayout();
                        var content = tab.Content is System.Windows.Controls.ScrollViewer scroll ? scroll.Content : tab.Content;
                        var panel = Assert.IsType<System.Windows.Controls.StackPanel>(content);
                        var text = panel.Children.OfType<System.Windows.Controls.TextBlock>().ToArray();
                        Assert.NotEmpty(text);
                        foreach (var block in text.Where(v => v.ReadLocalValue(System.Windows.Controls.TextBlock.ForegroundProperty) == System.Windows.DependencyProperty.UnsetValue))
                            Assert.Equal(expected,Assert.IsType<System.Windows.Media.SolidColorBrush>(block.Foreground).Color);
                    }
                    themes.Remove(dictionary);
                }
                draft.DisposeAsync().AsTask().GetAwaiter().GetResult();
                player.ShutdownAsync().GetAwaiter().GetResult();
            }
            catch (Exception error) { failure = error; }
            finally { window?.Close(); }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        Assert.True(thread.Join(TimeSpan.FromSeconds(30)),"Preferences theme test did not complete");
        if (failure is not null) System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(failure).Throw();
    }
    private static T? FindVisual<T>(System.Windows.DependencyObject root) where T : System.Windows.DependencyObject
    {
        if (root is T match) return match;
        for (var i = 0; i < System.Windows.Media.VisualTreeHelper.GetChildrenCount(root); i++)
            if (FindVisual<T>(System.Windows.Media.VisualTreeHelper.GetChild(root,i)) is { } found) return found;
        return null;
    }
    [Fact]
    public async Task ControlledOpenSelectsTheRequestedExistingItemWithoutDuplicatingPlaylist()
    {
        var directory = Path.Combine(Path.GetTempPath(),"nextplayer-controller-vm-" + Guid.NewGuid()); Directory.CreateDirectory(directory);
        try
        {
            var first = Path.Combine(directory,"first.mp4"); var second = Path.Combine(directory,"second.mkv");
            await File.WriteAllTextAsync(first,"fixture"); await File.WriteAllTextAsync(second,"fixture");
            var engine = new FakeEngine(); var vm = new MainViewModel(engine,new PlaylistService(),new FakeRepository(),new FakeStore(),new FakePicker([]),new ImmediateDispatcher(),new FakeLog());
            await vm.InitializeAsync(default); await vm.ImportPathsAsync([first,second],false,default);
            await vm.OpenControlledFileAsync(first,default); Assert.Equal(first,engine.Path);
            await vm.OpenControlledFileAsync(second,default); Assert.Equal(second,engine.Path);
            await vm.OpenControlledFileAsync(first,default); Assert.Equal(first,engine.Path); Assert.Equal(2,vm.Items.Count);
            await vm.ShutdownAsync();
        }
        finally { Directory.Delete(directory,true); }
    }
    [Fact]
    public async Task PreferencesDraftCancelApplyValidationAndSaveFailure()
    {
        var engine = new FakeEngine(); var store = new FakeStore();
        var player = new MainViewModel(engine,new PlaylistService(),new FakeRepository(),store,new FakePicker([]),new ImmediateDispatcher(),new FakeLog());
        await player.InitializeAsync(default);
        await using (var draft = new PreferencesViewModel(player))
        {
            draft.Volume = 21; draft.SeekStep = "3"; draft.AlwaysOnTop = true;
            draft.CancelCommand.Execute(null); Assert.Equal(80,player.Volume); Assert.Equal(5,player.SeekStepSeconds); Assert.False(player.AlwaysOnTop);
        }
        await using (var draft = new PreferencesViewModel(player))
        {
            draft.Volume = 37; draft.SeekStep = "3"; draft.AlwaysOnTop = true; draft.PlaylistVisible = false; draft.Presets = "0.7,1,2";
            await draft.ApplyCommand.ExecuteAsync(null);
            Assert.Equal(37,player.Volume); Assert.Equal(3,player.SeekStepSeconds); Assert.True(player.AlwaysOnTop); Assert.False(player.PlaylistVisible);
            Assert.Equal(3,store.Value.SeekStepSeconds); Assert.Equal(new double[]{0.7,1,2},store.Value.RatePresets);
            draft.SeekStep = "0"; await draft.ApplyCommand.ExecuteAsync(null); Assert.StartsWith("오류:",draft.Message); Assert.Equal(3,player.SeekStepSeconds);
            draft.SeekStep = "8"; store.FailWrites = true; await draft.ApplyCommand.ExecuteAsync(null); Assert.StartsWith("오류:",draft.Message); Assert.Equal(3,player.SeekStepSeconds);
            store.FailWrites = false; draft.ResetCommand.Execute(null); Assert.Equal("5",draft.SeekStep); Assert.Equal(3,player.SeekStepSeconds);
        }
        await player.ShutdownAsync();
    }
    [Fact]
    public async Task RelinkAfterSourceErrorDoesNotOverwriteLastSavedPositionWithZero()
    {
        var engine = new FakeEngine(); var repository = new FakeRepository();
        var vm = new MainViewModel(engine,new PlaylistService(),repository,new FakeStore(),new FakePicker([]),new ImmediateDispatcher(),new FakeLog());
        var directory = Path.Combine(Path.GetTempPath(),"nextplayer-relink-vm-" + Guid.NewGuid()); Directory.CreateDirectory(directory);
        try
        {
            var old = Path.Combine(directory,"old.mp4"); var next = Path.Combine(directory,"new.mp4"); await File.WriteAllTextAsync(old,"fixture");
            await vm.InitializeAsync(default); await vm.ImportPathsAsync([old],true,default);
            engine.Emit(new(PlaybackState.Playing,10000,30000,true,SourcePath:old));
            engine.Emit(new(PlaybackState.Error,0,0,false,SourcePath:old));
            Assert.Equal(10000,repository.LastPosition);
            await vm.RelinkAdvancedAsync(old,next,repository,default);
            Assert.Equal(10000,repository.LastPosition); Assert.Equal(next,Assert.Single(vm.Items).Path);
            Assert.Null(vm.CurrentPath); Assert.False(vm.CanSeek); Assert.Equal(0,vm.PositionSeconds);
            await vm.ShutdownAsync(); Assert.Equal(10000,repository.LastPosition);
        }
        finally { Directory.Delete(directory,true); }
    }
    [Fact]
    public async Task CommandsOpenRealSelectedPathsFilterWithoutMutatingAndPersistAudioPreferences()
    {
        var directory = Path.Combine(Path.GetTempPath(), "nextplayer-vm-" + Guid.NewGuid()); Directory.CreateDirectory(directory);
        var path = Path.Combine(directory, "first.mp4"); var second = Path.Combine(directory, "second.mkv");
        await File.WriteAllTextAsync(path, "fixture"); await File.WriteAllTextAsync(second, "fixture");
        var engine = new FakeEngine(); var store = new FakeStore(); var repository = new FakeRepository();
        var vm = new MainViewModel(engine, new PlaylistService(), repository, store, new FakePicker([path, second]), new ImmediateDispatcher(), new FakeLog());
        try
        {
            await vm.InitializeAsync(default);
            await vm.OpenFilesCommand.ExecuteAsync(null);
            Assert.Equal(path, engine.Path); Assert.Equal(2, vm.Items.Count);
            vm.Search = "second"; Assert.Single(vm.FilteredItems); Assert.Equal(2, vm.Items.Count);
            await vm.NextCommand.ExecuteAsync(null); Assert.Equal(second, engine.Path);
            engine.Emit(new(PlaybackState.Playing, 500, 30000, true, SourcePath: second));
            vm.PositionSeconds = 2; vm.PositionSeconds = 4;
            await Task.Delay(250); Assert.Equal(4000, engine.SeekMs);
            vm.PositionSeconds = 8; await vm.SeekAdvancedAsync(10000,default);
            await Task.Delay(150); Assert.Equal(10000,engine.SeekMs); // A stale delayed slider request cannot undo precise time/bookmark navigation.
            vm.Volume = 39; vm.ToggleMuteCommand.Execute(null); vm.ToggleThemeCommand.Execute(null);
            await vm.TogglePlayCommand.ExecuteAsync(null); Assert.Equal(1, engine.PauseCalls);
            vm.ToggleFullScreenCommand.Execute(null); Assert.True(vm.FullScreen);
            vm.AutoNext = true; vm.Repeat = RepeatMode.All;
            engine.Emit(new(PlaybackState.Ended, 30000, 30000, true, SourcePath: second));
            await Task.Delay(50); Assert.Equal(path, engine.Path); // EOF wraps to the first item.
            vm.Repeat = RepeatMode.One;
            engine.Emit(new(PlaybackState.Playing, 100, 30000, true, SourcePath: path));
            engine.Emit(new(PlaybackState.Ended, 30000, 30000, true, SourcePath: path));
            await Task.Delay(50); Assert.Equal(path, engine.Path);
            await vm.StopCommand.ExecuteAsync(null); Assert.Equal(PlaybackState.Stopped, vm.State); Assert.Equal(0, vm.PositionSeconds);
            int opens = engine.OpenCalls;
            await vm.TogglePlayCommand.ExecuteAsync(null);
            Assert.Equal(opens + 1, engine.OpenCalls); // Restart creates a fresh session/repeat boundary.
            await vm.StopCommand.ExecuteAsync(null);
            await vm.ShutdownAsync();
            Assert.Equal(39, store.Value.Volume); Assert.True(store.Value.Muted); Assert.False(store.Value.DarkTheme);
            Assert.True(engine.Stopped); Assert.Equal(2, repository.Entries.Count);
        }
        finally { Directory.Delete(directory, true); }
    }
    private sealed class ImmediateDispatcher : IUiDispatcher { public void Post(Action action) => action(); }
    private sealed class FakeLog : IAppLog { public void Info(string message) { } public void Error(Exception exception, string message) => throw new InvalidOperationException(message, exception); }
    private sealed class FakePicker(string[] files) : IFilePicker
    {
        public Task<IReadOnlyList<string>> PickFilesAsync(CancellationToken cancellationToken) => Task.FromResult<IReadOnlyList<string>>(files);
        public Task<string?> PickFolderAsync(CancellationToken cancellationToken) => Task.FromResult<string?>(null);
    }
    private sealed class FakeStore : ISettingsStore
    {
        public bool FailWrites;
        public PlayerSettings Value = new();
        public Task<PlayerSettings> LoadAsync(CancellationToken cancellationToken) => Task.FromResult(Value);
        public Task SaveAsync(PlayerSettings settings, CancellationToken cancellationToken) { if (FailWrites) throw new IOException("test write failure"); Value = settings; return Task.CompletedTask; }
    }
    private sealed class FakeRepository : IPlayerRepository, IBookmarkRepository
    {
        public IReadOnlyList<MediaEntry> Entries = [];
        public long LastPosition;
        public Task RelinkAsync(string oldPath,string newPath,CancellationToken token) { Entries = Entries.Select(x => x.Path == oldPath ? x with { Path = newPath } : x).ToArray(); return Task.CompletedTask; }
        public Task<IReadOnlyList<Bookmark>> ListBookmarksAsync(string path,CancellationToken token) => throw new NotSupportedException();
        public Task<Bookmark> AddBookmarkAsync(string path,long ms,string name,CancellationToken token) => throw new NotSupportedException();
        public Task RenameBookmarkAsync(Guid id,string name,CancellationToken token) => throw new NotSupportedException();
        public Task DeleteBookmarkAsync(Guid id,CancellationToken token) => throw new NotSupportedException();
        public Task InitializeAsync(CancellationToken cancellationToken) => Task.CompletedTask;
        public Task<IReadOnlyList<MediaEntry>> LoadPlaylistAsync(CancellationToken cancellationToken) => Task.FromResult(Entries);
        public Task SavePlaylistAsync(IReadOnlyList<MediaEntry> items, CancellationToken cancellationToken) { Entries = items; return Task.CompletedTask; }
        public Task<long> GetPositionAsync(string path, CancellationToken cancellationToken) => Task.FromResult(0L);
        public Task SavePositionAsync(string path, long milliseconds, CancellationToken cancellationToken) { LastPosition = milliseconds; return Task.CompletedTask; }
    }
    private sealed class FakeEngine : IPlaybackEngine
    {
        public event EventHandler<PlaybackSnapshot>? Changed;
        public string? Path; public long SeekMs; public int PauseCalls; public int OpenCalls; public bool Stopped;
        public void Emit(PlaybackSnapshot value) => Changed?.Invoke(this, value);
        public Task OpenAsync(string path, CancellationToken cancellationToken) { Path = path; ++OpenCalls; return Task.CompletedTask; }
        public Task TogglePauseAsync(CancellationToken cancellationToken) { ++PauseCalls; return Task.CompletedTask; }
        public Task StopAsync(CancellationToken cancellationToken) { Stopped = true; return Task.CompletedTask; }
        public Task SeekAsync(long milliseconds, CancellationToken cancellationToken) { SeekMs = milliseconds; return Task.CompletedTask; }
        public Task SetVolumeAsync(int volume, bool muted, CancellationToken cancellationToken) => Task.CompletedTask;
        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }
}
