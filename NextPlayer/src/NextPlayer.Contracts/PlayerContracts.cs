using NextPlayer.Domain.Models;
namespace NextPlayer.Contracts;

public interface IPlaybackEngine : IAsyncDisposable
{
    event EventHandler<PlaybackSnapshot>? Changed;
    Task OpenAsync(string path, CancellationToken cancellationToken);
    Task TogglePauseAsync(CancellationToken cancellationToken);
    Task StopAsync(CancellationToken cancellationToken);
    Task SeekAsync(long milliseconds, CancellationToken cancellationToken);
    Task SetVolumeAsync(int volume, bool muted, CancellationToken cancellationToken);
}
public interface ISettingsStore
{
    Task<PlayerSettings> LoadAsync(CancellationToken cancellationToken);
    Task SaveAsync(PlayerSettings settings, CancellationToken cancellationToken);
}
public interface IPlayerRepository
{
    Task InitializeAsync(CancellationToken cancellationToken);
    Task<IReadOnlyList<MediaEntry>> LoadPlaylistAsync(CancellationToken cancellationToken);
    Task SavePlaylistAsync(IReadOnlyList<MediaEntry> items, CancellationToken cancellationToken);
    Task<long> GetPositionAsync(string path, CancellationToken cancellationToken);
    Task SavePositionAsync(string path, long milliseconds, CancellationToken cancellationToken);
}
public interface IFilePicker
{
    Task<IReadOnlyList<string>> PickFilesAsync(CancellationToken cancellationToken);
    Task<string?> PickFolderAsync(CancellationToken cancellationToken);
}
public interface IUiDispatcher { void Post(Action action); }
public interface IAppLog
{
    void Info(string message);
    void Error(Exception exception, string message);
}

// Phase 4/5 extension boundaries only; no fake providers or inactive UI commands.
public interface ISpeechRecognitionService
{
    Task<IReadOnlyList<SubtitleSegment>> TranscribeAsync(string mediaPath, string language,
        IProgress<double> progress, CancellationToken cancellationToken);
}
public sealed record SubtitleSegment(int Index, TimeSpan Start, TimeSpan End, string OriginalText);
public sealed record TranslatedSubtitle(SubtitleSegment Source, string TranslatedText);
public interface ISubtitleTranslationService
{
    Task<IReadOnlyList<TranslatedSubtitle>> TranslateAsync(IReadOnlyList<SubtitleSegment> segments,
        string sourceLanguage, string targetLanguage, CancellationToken cancellationToken);
}
public interface ICycleDetector
{
    Task<IReadOnlyList<(TimeSpan Start, TimeSpan End)>> DetectAsync(string path, CancellationToken cancellationToken);
}

public interface IAudioDspEngine { Task SetDspAsync(AudioDspSettings settings, CancellationToken token); }
