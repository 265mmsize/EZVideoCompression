using NextPlayer.Domain.Models;
namespace NextPlayer.Contracts;

public interface ISubtitleProfileStore
{
    Task<SubtitleProfile?> GetSubtitleProfileAsync(string mediaPath,CancellationToken token);
    Task SaveSubtitleProfileAsync(string mediaPath,SubtitleProfile profile,CancellationToken token);
}
public interface ISubtitleTools
{
    Task<IReadOnlyList<EmbeddedSubtitle>> GetEmbeddedAsync(string mediaPath,CancellationToken token);
    Task<string> ExtractAsync(string mediaPath,int streamIndex,CancellationToken token);
    Task<string> StyleAsync(IReadOnlyList<SubtitleCue> cues,SubtitleTextStyle style,CancellationToken token);
    Task ExportAsync(IReadOnlyList<SubtitleCue> cues,long delayMs,string destination,IReadOnlyList<string> protectedPaths,CancellationToken token);
}
public sealed record SubtitleServices(IAdvancedPlaybackEngine Playback,ISubtitleReader Reader,ISubtitleTools Tools,ISubtitleProfileStore Profiles);
