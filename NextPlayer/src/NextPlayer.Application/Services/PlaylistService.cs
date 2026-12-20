using NextPlayer.Domain.Models;
namespace NextPlayer.Application.Services;

public sealed record ImportResult(IReadOnlyList<MediaEntry> Items, IReadOnlyList<string> Warnings);
public interface IPlaylistService
{
    Task<ImportResult> ImportAsync(IEnumerable<string> paths, IReadOnlyList<MediaEntry> existing,
        IProgress<int>? progress, CancellationToken cancellationToken);
}
public sealed class PlaylistService : IPlaylistService
{
    private static readonly HashSet<string> Extensions = new(StringComparer.OrdinalIgnoreCase)
    { ".mp4", ".mkv", ".avi", ".mov", ".wmv", ".webm", ".flv", ".mpeg", ".mpg", ".ts", ".m2ts", ".mp3", ".aac", ".wav", ".flac", ".ogg", ".opus", ".m4a" };
    public Task<ImportResult> ImportAsync(IEnumerable<string> paths, IReadOnlyList<MediaEntry> existing,
        IProgress<int>? progress, CancellationToken cancellationToken) => Task.Run(() =>
    {
        var items = existing.ToList();
        var known = new HashSet<string>(items.Select(x => x.Path), StringComparer.OrdinalIgnoreCase);
        var warnings = new List<string>();
        void Add(string file)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var full = Path.GetFullPath(file);
            if (!File.Exists(full)) { warnings.Add($"파일 없음: {file}"); return; }
            if (!Extensions.Contains(Path.GetExtension(full))) { warnings.Add($"지원 대상 확장자 아님: {Path.GetFileName(full)}"); return; }
            if (!known.Contains(full))
            {
                if (items.Count >= 10000) throw new InvalidOperationException("재생목록은 최대 10,000개입니다.");
                known.Add(full); items.Add(new MediaEntry(Guid.NewGuid(), full));
            }
            progress?.Report(items.Count);
        }
        foreach (var input in paths)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (Directory.Exists(input))
            {
                foreach (var file in Directory.EnumerateFiles(input).Order(StringComparer.OrdinalIgnoreCase))
                    if (Extensions.Contains(Path.GetExtension(file))) Add(file);
            }
            else Add(input);
        }
        return new ImportResult(items, warnings);
    }, cancellationToken);

    public static int NextIndex(int count, int current, RepeatMode repeat, bool automatic)
    {
        if (count == 0) return -1;
        if (automatic && repeat == RepeatMode.One && current >= 0) return current;
        if (current + 1 < count) return Math.Max(0, current + 1);
        return repeat == RepeatMode.All ? 0 : -1;
    }
}
