using System.Globalization;
using System.Text;
using System.Text.Json;
using NextPlayer.Contracts;
using NextPlayer.Domain.Models;
namespace NextPlayer.Infrastructure.FFmpeg;

public sealed class MediaInspector(ToolProcess process, Func<MediaTools> tools) : IMediaInspectionService
{
    public Task<MediaInformation> InspectAsync(string path, CancellationToken token) => Task.Run(async () =>
    {
        path = Path.GetFullPath(path); var file = new FileInfo(path);
        if (!file.Exists) throw new FileNotFoundException("미디어 파일이 없습니다.", path);
        var bytes = await process.RunAsync(tools().Ffprobe,
            ["-v", "error", "-show_streams", "-show_format", "-show_chapters", "-of", "json", path], 4 * 1024 * 1024, TimeSpan.FromSeconds(30), token);
        using var json = JsonDocument.Parse(bytes); var root = json.RootElement;
        var format = root.GetProperty("format");
        var chapters = new List<ChapterPoint>();
        if (root.TryGetProperty("chapters", out var chapterList)) foreach (var chapter in chapterList.EnumerateArray())
        {
            var name = chapter.TryGetProperty("tags", out var tags) ? Text(tags, "title") : "";
            chapters.Add(new(chapters.Count, string.IsNullOrEmpty(name) ? $"Chapter {chapters.Count + 1}" : name,
                (long)(Number(chapter, "start_time") * 1000), (long)(Number(chapter, "end_time") * 1000)));
        }
        VideoStreamInfo? video = null; var details = new StringBuilder();
        details.AppendLine($"파일: {path}\n크기: {file.Length:N0} bytes\n컨테이너: {Text(format, "format_name")}\n길이: {Text(format, "duration")} s\n시작: {Text(format, "start_time")} s");
        foreach (var stream in root.GetProperty("streams").EnumerateArray())
        {
            details.AppendLine($"Stream {Text(stream, "index")}: {Text(stream, "codec_type")} / {Text(stream, "codec_name")} / {Text(stream, "profile")}");
            if (Text(stream, "codec_type") == "video")
            {
                video ??= new((int)Number(stream, "index"), Text(stream, "codec_name"), (int)Number(stream, "width"), (int)Number(stream, "height"),
                    Text(stream, "pix_fmt"), Text(stream, "time_base"), Number(stream, "start_time"), Text(stream, "avg_frame_rate"), Text(stream, "r_frame_rate"),
                    Text(stream, "color_space"), Text(stream, "color_transfer"), Text(stream, "field_order"));
                details.AppendLine($"  {Text(stream, "width")}×{Text(stream, "height")} / {Text(stream, "pix_fmt")} / time_base={Text(stream, "time_base")}\n  avg={Text(stream, "avg_frame_rate")}, nominal={Text(stream, "r_frame_rate")} (VFR 판정 아님)\n  color={Text(stream, "color_space")} / transfer={Text(stream, "color_transfer")} / field={Text(stream, "field_order")}");
                if (stream.TryGetProperty("side_data_list", out var side)) details.AppendLine($"  side data: {side}");
            }
            else if (Text(stream, "codec_type") == "audio") details.AppendLine($"  {Text(stream, "sample_rate")} Hz / {Text(stream, "channels")} ch / {Text(stream, "channel_layout")}");
        }
        details.AppendLine("GPU 디코딩 실사용·HDR 모니터 출력은 이 메타데이터만으로 확인할 수 없습니다.");
        return new MediaInformation(path, file.Length, Number(format, "duration"), Number(format, "start_time"), Text(format, "format_name"), video, details.ToString(), chapters);
    }, token);
    private static string Text(JsonElement element, string name) => element.TryGetProperty(name, out var value) ? value.ToString() : "unknown";
    private static double Number(JsonElement element, string name) => double.TryParse(Text(element, name), NumberStyles.Float, CultureInfo.InvariantCulture, out var number) ? number : 0;
}
