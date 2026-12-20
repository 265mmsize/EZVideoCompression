using NextPlayer.Domain.Models;
namespace NextPlayer.Contracts;

public interface IAdvancedPlaybackEngine
{
    Task SetRateAsync(double rate, CancellationToken token);
    Task SetPausedAsync(bool paused, CancellationToken token);
    Task SetLoopAsync(LoopRange? loop, CancellationToken token);
    Task<PlaybackChoices> GetChoicesAsync(CancellationToken token);
    Task SelectAudioAsync(int id, CancellationToken token);
    Task SelectSubtitleAsync(int id, CancellationToken token);
    Task LoadSubtitleAsync(string path, CancellationToken token);
    Task LoadSubtitleForMediaAsync(string expectedMediaPath, string subtitlePath, CancellationToken token);
    Task SetDualCaptionAsync(string expectedMediaPath, bool enabled, Func<Task> updateOverlay, CancellationToken token);
    Task SetSubtitleDelayAsync(long milliseconds, CancellationToken token);
}
public interface IBookmarkRepository
{
    Task<IReadOnlyList<Bookmark>> ListBookmarksAsync(string path, CancellationToken token);
    Task<Bookmark> AddBookmarkAsync(string path, long timeMs, string name, CancellationToken token);
    Task RenameBookmarkAsync(Guid id, string name, CancellationToken token);
    Task DeleteBookmarkAsync(Guid id, CancellationToken token);
    Task RelinkAsync(string oldPath, string newPath, CancellationToken token);
}
public interface ISubtitleReader
{
    Task<SubtitleDocument> ReadAsync(string path, CancellationToken token);
    IReadOnlyList<string> FindFor(string mediaPath);
}
public interface IMediaInspectionService { Task<MediaInformation> InspectAsync(string path, CancellationToken token); }
public interface IFrameAnalysisService
{
    Task<IFrameSession> OpenAsync(string path, IProgress<AnalysisProgress>? progress, CancellationToken token);
}
public interface IFrameSession : IAsyncDisposable
{
    MediaInformation Media { get; }
    long Count { get; }
    bool VariableIntervals { get; }
    Task<FrameStamp> GetStampAsync(long ordinal, CancellationToken token);
    Task<long> FindTimeAsync(double seconds, CancellationToken token);
    Task<long> FindKeyFrameAsync(long ordinal, int direction, CancellationToken token);
    Task<FrameImage> RenderAsync(long ordinal, CancellationToken token);
}
public sealed record AdvancedServices(IAdvancedPlaybackEngine Playback, IBookmarkRepository Bookmarks,
    ISubtitleReader Subtitles, IMediaInspectionService Inspector, IFrameAnalysisService Frames);
