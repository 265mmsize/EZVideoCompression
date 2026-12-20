using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text;
namespace NextPlayer.Infrastructure.FFmpeg;

public sealed record MediaTools(string Ffmpeg, string Ffprobe)
{
    public static MediaTools Locate()
    {
        var directories = new List<string> { Path.Combine(AppContext.BaseDirectory, "tools", "ffmpeg") };
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
            directories.Add(Path.Combine(directory.FullName, "resources", "binaries", "win32-x64"));
        foreach (var directory in directories)
            if (File.Exists(Path.Combine(directory, "ffmpeg.exe")) && File.Exists(Path.Combine(directory, "ffprobe.exe")))
                return new(Path.Combine(directory, "ffmpeg.exe"), Path.Combine(directory, "ffprobe.exe"));
        throw new FileNotFoundException("FFmpeg/FFprobe를 찾지 못했습니다. tools/ffmpeg가 포함된 Phase 2 배포본을 사용하세요.");
    }
}
public sealed class ToolProcess : IAsyncDisposable
{
    private readonly CancellationTokenSource lifetime = new();
    private readonly ConcurrentDictionary<int, Process> active = new();
    public async Task<byte[]> RunAsync(string executable, IEnumerable<string> arguments, int maxBytes, TimeSpan timeout, CancellationToken token)
    {
        using var output = new MemoryStream();
        await RunCoreAsync(executable, arguments, async (stream, ct) =>
        {
            var buffer = new byte[32768]; int read;
            while ((read = await stream.ReadAsync(buffer, ct).ConfigureAwait(false)) > 0)
            { if (output.Length + read > maxBytes) throw new InvalidDataException("도구 출력 크기 제한을 초과했습니다."); await output.WriteAsync(buffer.AsMemory(0, read), ct).ConfigureAwait(false); }
        }, timeout, token).ConfigureAwait(false);
        return output.ToArray();
    }
    public Task LinesAsync(string executable, IEnumerable<string> arguments, Action<string> line, TimeSpan timeout, CancellationToken token) =>
        RunCoreAsync(executable, arguments, async (stream, ct) =>
        {
            using var reader = new StreamReader(stream, Encoding.UTF8);
            while (await reader.ReadLineAsync(ct).ConfigureAwait(false) is { } value)
            { if (value.Length > 65536) throw new InvalidDataException("프레임 인덱스 행이 너무 깁니다."); line(value); }
        }, timeout, token);
    private async Task RunCoreAsync(string executable, IEnumerable<string> arguments, Func<Stream, CancellationToken, Task> read,
        TimeSpan timeout, CancellationToken token)
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(token, lifetime.Token);
        linked.CancelAfter(timeout);
        using var process = new Process { StartInfo = new ProcessStartInfo(executable)
        { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true } };
        foreach (var argument in arguments) process.StartInfo.ArgumentList.Add(argument);
        linked.Token.ThrowIfCancellationRequested();
        if (!process.Start()) throw new IOException("미디어 도구를 시작하지 못했습니다.");
        active[process.Id] = process;
        var errors = new StringBuilder();
        var stderr = Task.Run(async () =>
        {
            var buffer = new char[2048]; int count;
            while ((count = await process.StandardError.ReadAsync(buffer, linked.Token)) > 0)
            { errors.Append(buffer, 0, count); if (errors.Length > 16384) errors.Remove(0, errors.Length - 16384); }
        });
        try
        {
            await read(process.StandardOutput.BaseStream, linked.Token).ConfigureAwait(false);
            await process.WaitForExitAsync(linked.Token).ConfigureAwait(false);
            await stderr.ConfigureAwait(false);
            if (process.ExitCode != 0) throw new InvalidDataException($"{Path.GetFileName(executable)} 실패: {errors}");
        }
        finally
        {
            if (!process.HasExited) { process.Kill(entireProcessTree: true); await process.WaitForExitAsync(CancellationToken.None).ConfigureAwait(false); }
            linked.Cancel();
            try { await stderr.ConfigureAwait(false); } catch (OperationCanceledException) when (linked.IsCancellationRequested) { /* Joined cancelled stderr reader. */ }
            active.TryRemove(process.Id, out _);
        }
    }
    public async ValueTask DisposeAsync()
    {
        lifetime.Cancel();
        foreach (var process in active.Values) if (!process.HasExited) process.Kill(entireProcessTree: true);
        while (!active.IsEmpty) await Task.Delay(20);
        lifetime.Dispose();
    }
}
