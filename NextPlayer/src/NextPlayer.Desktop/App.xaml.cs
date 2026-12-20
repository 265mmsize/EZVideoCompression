using System.Windows;
using System.IO;
using Microsoft.Extensions.DependencyInjection;
using NextPlayer.Application.Services;
using NextPlayer.Contracts;
using NextPlayer.Desktop.Services;
using NextPlayer.Desktop.ViewModels;
using NextPlayer.Desktop.Views;
using NextPlayer.Infrastructure.Configuration;
using NextPlayer.Infrastructure.Persistence;
using NextPlayer.Infrastructure.Playback;
using Serilog;
using NextPlayer.Infrastructure.FFmpeg;

namespace NextPlayer.Desktop;

public partial class App : System.Windows.Application
{
    private ServiceProvider? services;
    private VideoSlimBridge? bridge;
    public async Task StopBridgeAsync() { if (bridge is { } current) { bridge = null; await current.DisposeAsync(); } }
    public async Task ReleaseServicesAsync() { if (services is { } provider) { services = null; await provider.DisposeAsync(); } }
    protected override async void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        try
        {
            var paths = new List<string>();
            string? controller = null;
            var data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "NextPlayer");
            for (int i = 0; i < e.Args.Length; ++i)
            {
                if (e.Args[i] == "--data-dir") { if (++i >= e.Args.Length) throw new ArgumentException("--data-dir requires a path"); data = Path.GetFullPath(e.Args[i]); }
                else if (e.Args[i] == "--videoslim-pipe") { if (++i >= e.Args.Length) throw new ArgumentException("Missing controller pipe"); controller = e.Args[i]; }
                else if (e.Args[i].StartsWith("--")) throw new ArgumentException("Unknown option: " + e.Args[i]);
                else paths.Add(e.Args[i]);
            }
            Directory.CreateDirectory(data);
            Log.Logger = new LoggerConfiguration().MinimumLevel.Information()
                .WriteTo.File(Path.Combine(data, "logs", "nextplayer-.log"), rollingInterval: RollingInterval.Day, retainedFileCountLimit: 7, fileSizeLimitBytes: 5_000_000, rollOnFileSizeLimit: true).CreateLogger();
            var collection = new ServiceCollection();
            collection.AddSingleton<IAppLog>(new SerilogAppLog(Log.Logger));
            collection.AddSingleton<ISettingsStore>(sp => new JsonSettingsStore(Path.Combine(data, "settings.json"), sp.GetRequiredService<IAppLog>()));
            var repository = new SqlitePlayerRepository(Path.Combine(data, "nextplayer.db"));
            collection.AddSingleton<IPlayerRepository>(repository);
            collection.AddSingleton<IBookmarkRepository>(repository);
            collection.AddSingleton<ToolProcess>();
            collection.AddSingleton<ISubtitleReader>(sp => new SubtitleReader(Path.Combine(data,"subtitle-cache"), sp.GetRequiredService<IAppLog>()));
            collection.AddSingleton<IMediaInspectionService>(sp => new MediaInspector(sp.GetRequiredService<ToolProcess>(), MediaTools.Locate));
            collection.AddSingleton<IFrameAnalysisService>(sp => new FrameAnalysisService(sp.GetRequiredService<ToolProcess>(), MediaTools.Locate, sp.GetRequiredService<IMediaInspectionService>(), Path.Combine(data,"frame-cache")));
            collection.AddSingleton<IPlaylistService, PlaylistService>();
            collection.AddSingleton<IUiDispatcher, WpfDispatcher>();
            collection.AddSingleton<IFilePicker, WindowsFilePicker>();
            collection.AddSingleton<VlcPlaybackEngine>(sp => new VlcPlaybackEngine(sp.GetRequiredService<IAppLog>(), managedAudio: true));
            collection.AddSingleton<IPlaybackEngine>(sp => sp.GetRequiredService<VlcPlaybackEngine>());
            collection.AddSingleton<IAdvancedPlaybackEngine>(sp => sp.GetRequiredService<VlcPlaybackEngine>());
            collection.AddSingleton<AdvancedServices>();
            collection.AddSingleton<MainViewModel>(); collection.AddSingleton<MainWindow>();
            services = collection.BuildServiceProvider();
            // Loading native modules and starting libvlc is not a UI-thread operation.
            await Task.Run(() => services.GetRequiredService<VlcPlaybackEngine>());
            var window = services.GetRequiredService<MainWindow>();
            MainWindow = window; window.Show();
            if (controller is not null) window.Title = "VideoSlim Desktop · 고급 플레이어";
            await window.InitializeAsync(paths);
            if (controller is not null) bridge = new VideoSlimBridge(controller,window,services.GetRequiredService<MainViewModel>(),services.GetRequiredService<IAdvancedPlaybackEngine>(),services.GetRequiredService<ISubtitleReader>());
            Log.Information("HongsPlayer started; data directory {Directory}", data);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Startup failed");
            MessageBox.Show(ex.Message, "HongsPlayer 시작 오류", MessageBoxButton.OK, MessageBoxImage.Error);
            await StopBridgeAsync();
            if (services is not null) await services.DisposeAsync();
            Shutdown(1);
        }
    }
    protected override void OnExit(ExitEventArgs e)
    {
        Log.CloseAndFlush();
        base.OnExit(e);
    }
}
