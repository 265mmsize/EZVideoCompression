using System.Text;
using NextPlayer.Application.Services;
using NextPlayer.Contracts;
using NextPlayer.Domain.Models;
namespace NextPlayer.Infrastructure.Playback;

public sealed class SubtitleReader(string tempDirectory, IAppLog log) : ISubtitleReader, IAsyncDisposable
{
    private static readonly HashSet<string> Formats = new(StringComparer.OrdinalIgnoreCase) { ".srt", ".vtt", ".ass", ".ssa", ".smi" };
    private readonly List<string> owned = [];
    public IReadOnlyList<string> FindFor(string mediaPath)
    {
        var directory = Path.GetDirectoryName(Path.GetFullPath(mediaPath))!;
        var name = Path.GetFileNameWithoutExtension(mediaPath);
        return Directory.EnumerateFiles(directory).Where(p => Formats.Contains(Path.GetExtension(p)) &&
            (Path.GetFileNameWithoutExtension(p).Equals(name, StringComparison.OrdinalIgnoreCase) || Path.GetFileName(p).StartsWith(name + ".", StringComparison.OrdinalIgnoreCase)))
            .Order(StringComparer.OrdinalIgnoreCase).Take(100).ToArray();
    }
    public async Task<SubtitleDocument> ReadAsync(string path, CancellationToken token)
    {
        var info = new FileInfo(Path.GetFullPath(path));
        var format = info.Extension.TrimStart('.').ToLowerInvariant();
        if (!Formats.Contains(info.Extension)) throw new NotSupportedException("SRT/SMI/ASS/SSA/VTT 자막을 선택하세요.");
        if (!info.Exists || info.Length > 8 * 1024 * 1024) throw new InvalidDataException("자막 파일이 없거나 8 MiB를 초과합니다.");
        var bytes = await File.ReadAllBytesAsync(info.FullName, token);
        string text, encoding;
        if (bytes.AsSpan().StartsWith(new byte[] { 0xff, 0xfe })) { text = new UnicodeEncoding(false, true, true).GetString(bytes, 2, bytes.Length - 2); encoding = "UTF-16LE"; }
        else if (bytes.AsSpan().StartsWith(new byte[] { 0xfe, 0xff })) { text = new UnicodeEncoding(true, true, true).GetString(bytes, 2, bytes.Length - 2); encoding = "UTF-16BE"; }
        else
        {
            try { text = new UTF8Encoding(false, true).GetString(bytes).TrimStart('\ufeff'); encoding = "UTF-8"; }
            catch (DecoderFallbackException)
            {
                Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
                text = Encoding.GetEncoding(949, EncoderFallback.ExceptionFallback, DecoderFallback.ExceptionFallback).GetString(bytes); encoding = "CP949 (추정)";
            }
        }
        var cues = await Task.Run(() => SubtitleParser.Parse(text, format), token);
        Directory.CreateDirectory(tempDirectory);
        var copy = Path.Combine(tempDirectory, Guid.NewGuid().ToString("N") + info.Extension);
        lock (owned) owned.Add(copy);
        await File.WriteAllTextAsync(copy, text, new UTF8Encoding(false), token);
        return new(info.FullName, format, encoding, cues, copy);
    }
    public ValueTask DisposeAsync()
    {
        lock (owned)
        {
            foreach (var path in owned) try { File.Delete(path); } catch (IOException e) { log.Error(e, "Subtitle temporary file cleanup failed"); }
            owned.Clear();
        }
        return ValueTask.CompletedTask;
    }
}
