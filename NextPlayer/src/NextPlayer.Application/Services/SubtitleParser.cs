using System.Net;
using System.Text.RegularExpressions;
using NextPlayer.Domain.Models;
namespace NextPlayer.Application.Services;

public static partial class SubtitleParser
{
    private static readonly Regex Tags = new("<[^>]+>|\\{\\\\[^}]*\\}", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
    private static string Clean(string value) => WebUtility.HtmlDecode(Tags.Replace(
        Regex.Replace(value, "<br\\s*/?>|\\\\[Nn]", "\n", RegexOptions.IgnoreCase, TimeSpan.FromSeconds(1)), "")).Trim();
    public static IReadOnlyList<SubtitleCue> Parse(string text, string format)
    {
        var cues = new List<SubtitleCue>();
        if (format is "ass" or "ssa")
        {
            bool events = false; string[] fields = [];
            foreach (var raw in text.Split('\n'))
            {
                var line = raw.Trim();
                if (line.StartsWith('[')) { events = line.Equals("[Events]", StringComparison.OrdinalIgnoreCase); continue; }
                if (!events) continue;
                if (line.StartsWith("Format:", StringComparison.OrdinalIgnoreCase)) { fields = line[7..].Split(',').Select(x => x.Trim().ToLowerInvariant()).ToArray(); continue; }
                if (!line.StartsWith("Dialogue:", StringComparison.OrdinalIgnoreCase)) continue;
                int start = Array.IndexOf(fields, "start"), end = Array.IndexOf(fields, "end"), body = Array.IndexOf(fields, "text");
                if (start < 0 || end < 0 || body != fields.Length - 1) continue;
                var values = line[9..].TrimStart().Split(',', fields.Length);
                if (values.Length == fields.Length) Add(values[start], values[end], values[body]);
            }
        }
        else if (format == "smi")
        {
            var sync = Regex.Matches(text, "<sync\\b[^>]*start\\s*=\\s*[\"']?(?<ms>\\d+)[\"']?[^>]*>(?<text>.*?)(?=<sync\\b|$)", RegexOptions.IgnoreCase | RegexOptions.Singleline, TimeSpan.FromSeconds(2));
            string? language = null;
            for (int i = 0; i + 1 < sync.Count; i++)
            {
                var body = sync[i].Groups["text"].Value;
                var paragraphs = Regex.Matches(body, "<p\\b[^>]*class\\s*=\\s*[\"']?(?<class>[^\"'\\s>]+)[\"']?[^>]*>(?<text>.*?)(?=<p\\b|$)", RegexOptions.IgnoreCase | RegexOptions.Singleline, TimeSpan.FromSeconds(1));
                if (paragraphs.Count > 0)
                {
                    language ??= paragraphs[0].Groups["class"].Value;
                    body = paragraphs.Cast<Match>().FirstOrDefault(p => p.Groups["class"].Value.Equals(language, StringComparison.OrdinalIgnoreCase))?.Groups["text"].Value ?? "";
                }
                var clean = Clean(body);
                if (!string.IsNullOrWhiteSpace(clean)) cues.Add(new(long.Parse(sync[i].Groups["ms"].Value), long.Parse(sync[i + 1].Groups["ms"].Value), clean));
            }
        }
        else
        {
            foreach (var block in text.Replace("\r", "").Split("\n\n", StringSplitOptions.RemoveEmptyEntries))
            {
                var lines = block.Split('\n'); int index = Array.FindIndex(lines, l => l.Contains("-->"));
                if (index < 0) continue;
                var times = lines[index].Split("-->");
                if (times.Length == 2) Add(times[0].Trim(), times[1].Trim().Split(' ')[0], string.Join('\n', lines.Skip(index + 1)));
            }
        }
        if (cues.Count > 100000) throw new InvalidDataException("자막 구간이 너무 많습니다 (최대 100,000개).");
        return cues.Where(x => x.StartMs >= 0 && x.EndMs > x.StartMs && !string.IsNullOrWhiteSpace(x.Text)).OrderBy(x => x.StartMs).ToArray();
        void Add(string a, string b, string body)
        {
            try { cues.Add(new(PlaybackValues.ParseTime(a.Replace(',', '.')), PlaybackValues.ParseTime(b.Replace(',', '.')), Clean(body))); }
            catch (FormatException e) { throw new InvalidDataException("자막 시간 형식이 잘못되었습니다: " + a, e); }
        }
    }
}
