using System.Globalization;
namespace NextPlayer.Domain.Models;

public sealed record PlaybackTrack(int Id, string Name);
public sealed record ChapterPoint(int Index, string Name, long StartMs, long EndMs);
public sealed record PlaybackChoices(IReadOnlyList<PlaybackTrack> Audio, IReadOnlyList<PlaybackTrack> Subtitles,
    int AudioId, int SubtitleId, long SubtitleDelayMs);
public sealed record LoopRange(long StartMs, long EndMs)
{
    public static LoopRange Validate(long start, long end, long duration)
    {
        if (start < 0 || end < start || end - start < 250 || (duration > 0 && end > duration))
            throw new ArgumentException("A-B 구간은 0초 이상, 길이 0.25초 이상이며 영상 길이 이내여야 합니다.");
        return new(start, end);
    }
}
public sealed record Bookmark(Guid Id, Guid MediaFileId, long TimeMs, string Name)
{
    public string Display => $"{TimeMs / 3600000:00}:{TimeMs / 60000 % 60:00}:{TimeMs / 1000 % 60:00}.{TimeMs % 1000:000}  {Name}";
}
public sealed record SubtitleCue(long StartMs, long EndMs, string Text)
{
    public string Display => $"{StartMs / 60000:00}:{StartMs / 1000 % 60:00}  {Text.Replace('\n', ' ')}";
}
public sealed record SubtitleDocument(string Path, string Format, string Encoding, IReadOnlyList<SubtitleCue> Cues, string? PlaybackPath = null);
public sealed record VideoStreamInfo(int Index, string Codec, int Width, int Height, string PixelFormat,
    string TimeBase, double StartSeconds, string AverageRate, string NominalRate, string ColorSpace, string Transfer, string FieldOrder);
public sealed record MediaInformation(string Path, long SizeBytes, double DurationSeconds, double StartSeconds,
    string Container, VideoStreamInfo? Video, string Details, IReadOnlyList<ChapterPoint> Chapters);
public sealed record FrameStamp(long Number, long Pts, bool KeyFrame, string PictureType, double Seconds);
public sealed record FrameImage(FrameStamp Frame, ReadOnlyMemory<byte> Png);
public sealed record AnalysisProgress(long Frames, double? Fraction);

public static class PlaybackValues
{
    public static double Rate(double value)
    {
        if (!double.IsFinite(value) || value < 0.1 || value > 4 || Math.Abs(value * 10 - Math.Round(value * 10)) > 0.00001)
            throw new ArgumentException("배속은 0.1~4.0 범위의 0.1 단위 값이어야 합니다.");
        return Math.Round(value, 1);
    }
    public static long ParseTime(string text)
    {
        var parts = text.Trim().Split(':');
        if (parts.Length is < 1 or > 3) throw new FormatException("시간은 초 또는 HH:MM:SS.mmm 형식입니다.");
        decimal seconds = 0;
        for (int i = 0; i < parts.Length; i++)
        {
            var part = parts[i];
            if (!decimal.TryParse(part, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var number) || number < 0)
                throw new FormatException("시간 값이 올바르지 않습니다.");
            if (i > 0 && number >= 60) throw new FormatException("분/초는 60 미만이어야 합니다.");
            if (i < parts.Length-1 && number != decimal.Truncate(number)) throw new FormatException("소수점은 초에만 사용할 수 있습니다.");
            seconds = checked(seconds * 60 + number);
        }
        return checked((long)decimal.Round(seconds * 1000, 0, MidpointRounding.AwayFromZero));
    }
    public static string Time(long ms) => $"{ms / 3600000:00}:{ms / 60000 % 60:00}:{ms / 1000 % 60:00}.{ms % 1000:000}";
}
