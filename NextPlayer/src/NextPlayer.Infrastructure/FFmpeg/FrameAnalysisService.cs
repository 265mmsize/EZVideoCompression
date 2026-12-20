using System.Buffers.Binary;
using System.Globalization;
using NextPlayer.Contracts;
using NextPlayer.Domain.Models;
namespace NextPlayer.Infrastructure.FFmpeg;

/// <summary>Disk-backed decoded-frame index; PNGs are selected by ordinal, never by FPS arithmetic.</summary>
public sealed class FrameAnalysisService(ToolProcess process, Func<MediaTools> tools, IMediaInspectionService inspector, string cacheRoot) : IFrameAnalysisService
{
    public Task<IFrameSession> OpenAsync(string path, IProgress<AnalysisProgress>? progress, CancellationToken token) => Task.Run<IFrameSession>(async () =>
    {
        var media = await inspector.InspectAsync(path, token);
        if (media.Video is null) throw new NotSupportedException("이 파일에는 분석할 영상 트랙이 없습니다.");
        var identity = new FileInfo(media.Path); long size = identity.Length; var modified = identity.LastWriteTimeUtc;
        var ratio = media.Video.TimeBase.Split('/');
        if (ratio.Length != 2 || !long.TryParse(ratio[0], out long numerator) || !long.TryParse(ratio[1], out long denominator) || numerator <= 0 || denominator <= 0)
            throw new InvalidDataException("프레임 time_base가 올바르지 않습니다.");
        var directory = Path.Combine(cacheRoot, Guid.NewGuid().ToString("N")); Directory.CreateDirectory(directory);
        var index = Path.Combine(directory, "frames.bin"); var keys = Path.Combine(directory, "keys.bin");
        long count = 0, keyCount = 0, previous = long.MinValue, firstDelta = -1; bool variable = false;
        try
        {
            using (var output = new FileStream(index, FileMode.CreateNew))
            using (var keyOutput = new FileStream(keys, FileMode.CreateNew))
            {
                await process.LinesAsync(tools().Ffprobe,
                    ["-v", "error", "-threads", "1", "-select_streams", "v:0", "-show_frames", "-show_entries", "frame=best_effort_timestamp,key_frame,pict_type", "-of", "compact=p=0:nk=0", media.Path], line =>
                    {
                        var fields = line.Split('|').Select(x => x.Split('=', 2)).Where(x => x.Length == 2).GroupBy(x => x[0]).ToDictionary(x => x.Key, x => x.First()[1]);
                        if (!fields.TryGetValue("best_effort_timestamp", out var value)) return; // e.g. separate SEI records
                        if (!long.TryParse(value, out var pts)) throw new InvalidDataException("유효한 PTS가 없는 프레임은 정밀 분석할 수 없습니다.");
                        if (previous != long.MinValue)
                        {
                            if (pts < previous) throw new InvalidDataException("비단조 PTS: 이 입력의 정밀 시간 탐색은 지원하지 않습니다.");
                            long delta = checked(pts - previous);
                            if (firstDelta < 0) firstDelta = delta; else if (Math.Abs(delta - firstDelta) > 1) variable = true;
                        }
                        previous = pts;
                        if (count >= 20000000) throw new InvalidDataException("분석 인덱스 한도 (20,000,000 프레임)를 초과했습니다.");
                        bool key = fields.GetValueOrDefault("key_frame") == "1";
                        var record = new byte[16]; BinaryPrimitives.WriteInt64LittleEndian(record, pts); record[8] = (byte)(key ? 1 : 0);
                        record[9] = (byte)(fields.GetValueOrDefault("pict_type", "?")[0]); output.Write(record);
                        if (key) { var number = new byte[8]; BinaryPrimitives.WriteInt64LittleEndian(number, count); keyOutput.Write(number); ++keyCount; }
                        ++count;
                        if (count % 200 == 0) progress?.Report(new(count, media.DurationSeconds > 0 ? Math.Clamp(((double)pts * numerator / denominator - media.StartSeconds) / media.DurationSeconds, 0, 1) : null));
                    }, TimeSpan.FromMinutes(30), token);
            }
            if (count == 0) throw new InvalidDataException("디코딩된 영상 프레임이 없습니다.");
            CheckIdentity(media.Path, size, modified);
            progress?.Report(new(count, 1));
            return new Session(process, tools, media, directory, count, keyCount, numerator, denominator, size, modified, variable);
        }
        catch { if (File.Exists(index)) File.Delete(index); if (File.Exists(keys)) File.Delete(keys); Directory.Delete(directory); throw; }
    }, token);
    private static void CheckIdentity(string path, long size, DateTime time)
    {
        var file = new FileInfo(path);
        if (!file.Exists || file.Length != size || file.LastWriteTimeUtc != time) throw new IOException("분석 중 원본 파일이 변경·이동되었습니다. 분석 창을 다시 여세요.");
    }
    private sealed class Session : IFrameSession
    {
        private readonly ToolProcess process;
        private readonly Func<MediaTools> tools;
        private readonly string directory;
        private readonly FileStream index, keys;
        private readonly long numerator, denominator, size, keyCount;
        private readonly DateTime modified;
        private readonly SemaphoreSlim gate = new(1, 1);
        private readonly CancellationTokenSource lifetime = new();
        private readonly Dictionary<long, byte[]> cache = [];
        private readonly Queue<long> order = new();
        private long cacheBytes;
        private bool disposed;
        public MediaInformation Media { get; }
        public long Count { get; }
        public bool VariableIntervals { get; }
        public Session(ToolProcess process, Func<MediaTools> tools, MediaInformation media, string directory, long count, long keyCount,
            long numerator, long denominator, long size, DateTime modified, bool variable)
        {
            this.process = process; this.tools = tools; Media = media; this.directory = directory; Count = count; this.keyCount = keyCount;
            this.numerator = numerator; this.denominator = denominator; this.size = size; this.modified = modified; VariableIntervals = variable;
            index = File.OpenRead(Path.Combine(directory, "frames.bin")); keys = File.OpenRead(Path.Combine(directory, "keys.bin"));
        }
        public async Task<FrameStamp> GetStampAsync(long ordinal, CancellationToken token)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            if (ordinal < 0 || ordinal >= Count) throw new ArgumentOutOfRangeException(nameof(ordinal));
            var data = new byte[16];
            int count = await RandomAccess.ReadAsync(index.SafeFileHandle, data, ordinal * 16, token);
            if (count != 16) throw new EndOfStreamException("프레임 인덱스가 손상되었습니다.");
            var pts = BinaryPrimitives.ReadInt64LittleEndian(data);
            return new(ordinal, pts, data[8] == 1, ((char)data[9]).ToString(), (double)((decimal)pts * numerator / denominator) - Media.StartSeconds);
        }
        public async Task<long> FindTimeAsync(double seconds, CancellationToken token)
        {
            if (!double.IsFinite(seconds)) throw new ArgumentOutOfRangeException(nameof(seconds));
            long lo = 0, hi = Count - 1;
            while (lo < hi) { long mid = lo + (hi - lo + 1) / 2; if ((await GetStampAsync(mid, token)).Seconds <= seconds) lo = mid; else hi = mid - 1; }
            return lo;
        }
        private async Task<long> ReadKey(long position, CancellationToken token)
        {
            var data = new byte[8]; if (await RandomAccess.ReadAsync(keys.SafeFileHandle, data, position * 8, token) != 8) throw new EndOfStreamException();
            return BinaryPrimitives.ReadInt64LittleEndian(data);
        }
        public async Task<long> FindKeyFrameAsync(long ordinal, int direction, CancellationToken token)
        {
            if (direction is not (-1 or 1)) throw new ArgumentOutOfRangeException(nameof(direction));
            if (keyCount == 0) return Math.Clamp(ordinal, 0, Count - 1);
            long lo = 0, hi = keyCount;
            while (lo < hi) { long mid = lo + (hi - lo) / 2; if (await ReadKey(mid, token) < (direction > 0 ? ordinal + 1 : ordinal)) lo = mid + 1; else hi = mid; }
            long target = direction > 0 ? Math.Min(lo, keyCount - 1) : Math.Max(0, lo - 1);
            return await ReadKey(target, token);
        }
        public async Task<FrameImage> RenderAsync(long ordinal, CancellationToken token)
        {
            using var linked = CancellationTokenSource.CreateLinkedTokenSource(token, lifetime.Token);
            await gate.WaitAsync(linked.Token);
            try
            {
                ObjectDisposedException.ThrowIf(disposed, this); CheckIdentity(Media.Path, size, modified);
                var stamp = await GetStampAsync(ordinal, linked.Token);
                if (!cache.TryGetValue(ordinal, out var png))
                {
                    // Decode from the beginning: stable ordinal identity, including duplicate PTS and B-frames.
                    // Deliberately no unverified keyframe seek optimization. Cached nearby frames avoid repeat work.
                    png = await process.RunAsync(tools().Ffmpeg,
                        ["-hide_banner", "-loglevel", "error", "-nostdin", "-threads", "1", "-i", Media.Path, "-map", "0:v:0", "-an", "-sn", "-vf",
                        $"select=eq(n\\,{ordinal.ToString(CultureInfo.InvariantCulture)}),scale=w='min(960,540*dar)':h='min(540,960/dar)',setsar=1",
                        "-fps_mode", "passthrough", "-frames:v", "1", "-c:v", "png", "-threads", "1", "-f", "image2pipe", "pipe:1"],
                        8 * 1024 * 1024, TimeSpan.FromMinutes(10), linked.Token);
                    if (png.Length < 8 || !png.AsSpan(0, 8).SequenceEqual(new byte[] {137,80,78,71,13,10,26,10})) throw new InvalidDataException("요청한 프레임의 PNG 출력이 없습니다.");
                    CheckIdentity(Media.Path, size, modified);
                    cache[ordinal] = png; order.Enqueue(ordinal); cacheBytes += png.Length;
                    while (order.Count > 12 || cacheBytes > 32 * 1024 * 1024) { var old = order.Dequeue(); cacheBytes -= cache[old].Length; cache.Remove(old); }
                }
                return new(stamp, png);
            }
            finally { gate.Release(); }
        }
        public async ValueTask DisposeAsync()
        {
            if (disposed) return;
            lifetime.Cancel(); await gate.WaitAsync();
            try
            {
                if (disposed) return; disposed = true;
                index.Dispose(); keys.Dispose(); cache.Clear();
                File.Delete(Path.Combine(directory, "frames.bin")); File.Delete(Path.Combine(directory, "keys.bin")); Directory.Delete(directory);
            }
            finally { gate.Release(); }
            lifetime.Dispose();
        }
    }
}
