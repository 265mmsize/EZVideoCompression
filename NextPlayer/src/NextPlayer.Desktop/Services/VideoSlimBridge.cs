using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Windows;
using NextPlayer.Contracts;
using NextPlayer.Desktop.ViewModels;
using NextPlayer.Desktop.Views;
using NextPlayer.Domain.Models;
using Serilog;

namespace NextPlayer.Desktop.Services;

/// <summary>One inherited app session, local current-user pipe. Disconnect closes this owned player.</summary>
public sealed class VideoSlimBridge : IAsyncDisposable
{
    private readonly MainWindow window;
    private readonly MainViewModel vm;
    private readonly IAdvancedPlaybackEngine engine;
    private readonly ISubtitleReader subtitles;
    private readonly NamedPipeServerStream pipe;
    private readonly CancellationTokenSource lifetime = new();
    private readonly SemaphoreSlim writing = new(1,1);
    private readonly Task run;
    private bool disposed;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    public VideoSlimBridge(string name,MainWindow window,MainViewModel vm,IAdvancedPlaybackEngine engine,ISubtitleReader subtitles)
    {
        if (!System.Text.RegularExpressions.Regex.IsMatch(name,"^videoslim-nextplayer-[a-f0-9]{32}$")) throw new ArgumentException("Invalid controller pipe");
        this.window = window; this.vm = vm; this.engine = engine; this.subtitles = subtitles;
        pipe = new NamedPipeServerStream(name,PipeDirection.InOut,1,PipeTransmissionMode.Byte,PipeOptions.Asynchronous|PipeOptions.CurrentUserOnly);
        run = Task.Run(RunAsync);
    }
    private object Status()
    {
        var value = vm.CurrentPlayback;
        return new { state = vm.State.ToString(), path = vm.CurrentPath, fileName = vm.CurrentPath is null ? "" : Path.GetFileName(vm.CurrentPath),
            timeMs = value.TimeMs, durationMs = value.DurationMs, canSeek = vm.CanSeek, rate = value.RequestedRate,
            volume = vm.Volume, muted = vm.Muted, error = vm.Error, playedAudioBuffers = value.PlayedAudioBuffers, displayedPictures = value.DisplayedPictures };
    }
    private async Task WriteAsync(StreamWriter writer,object value,CancellationToken token)
    {
        var line = JsonSerializer.Serialize(value,Json);
        if (Encoding.UTF8.GetByteCount(line) > 65536) throw new InvalidDataException("Controller message limit exceeded");
        await writing.WaitAsync(token);
        try { await writer.WriteLineAsync(line.AsMemory(),token); await writer.FlushAsync(token); }
        finally { writing.Release(); }
    }
    private async Task RunAsync()
    {
        var token = lifetime.Token; Task publishing = Task.CompletedTask;
        StreamReader? reader = null; StreamWriter? writer = null;
        try
        {
            using var startup = CancellationTokenSource.CreateLinkedTokenSource(token); startup.CancelAfter(TimeSpan.FromSeconds(30));
            await pipe.WaitForConnectionAsync(startup.Token);
            reader = new StreamReader(pipe,new UTF8Encoding(false,true),false,4096,leaveOpen:true);
            writer = new StreamWriter(pipe,new UTF8Encoding(false),4096,leaveOpen:true) { NewLine = "\n" };
            await WriteAsync(writer,new { protocol = 1, @event = "ready", status = await window.Dispatcher.InvokeAsync(Status).Task },token);
            publishing = PublishAsync(writer,token);
            while (await reader.ReadLineAsync(token) is { } line)
            {
                if (Encoding.UTF8.GetByteCount(line) > 65536) throw new InvalidDataException("Controller request too large");
                string? id = null;
                try
                {
                    using var message = JsonDocument.Parse(line); var request = message.RootElement;
                    id = request.GetProperty("id").GetString(); if (!Guid.TryParse(id,out _)) throw new InvalidDataException("Invalid request ID");
                    var command = request.GetProperty("command").GetString();
                    if (command != "close")
                        await window.Dispatcher.InvokeAsync(() => ExecuteAsync(command,request,token)).Task.Unwrap();
                    var state = await window.Dispatcher.InvokeAsync(Status).Task;
                    await WriteAsync(writer,new { id, ok = true, status = state },token);
                    if (command == "close") { _ = window.Dispatcher.BeginInvoke(() => window.Close()); break; }
                }
                catch (OperationCanceledException) when (token.IsCancellationRequested) { break; }
                catch (Exception e)
                {
                    Log.Error(e,"VideoSlim player request failed");
                    await WriteAsync(writer,new { id, ok = false, error = e.Message.Length > 1000 ? e.Message[..1000] : e.Message },token);
                }
            }
        }
        catch (Exception e) when (e is OperationCanceledException or IOException or ObjectDisposedException)
        { if (!disposed) Log.Information("VideoSlim controller disconnected: {Reason}",e.Message); }
        catch (Exception e) { Log.Error(e,"VideoSlim bridge stopped"); }
        finally
        {
            lifetime.Cancel();
            try { await publishing; } catch (Exception e) when (e is OperationCanceledException or IOException or ObjectDisposedException) { }
            try { writer?.Dispose(); reader?.Dispose(); } catch (Exception e) when (e is IOException or ObjectDisposedException) { }
            if (!disposed && !window.Dispatcher.HasShutdownStarted) _ = window.Dispatcher.BeginInvoke(() => window.Close());
        }
    }
    private async Task PublishAsync(StreamWriter writer,CancellationToken token)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(250));
        try
        {
            while (await timer.WaitForNextTickAsync(token))
                await WriteAsync(writer,new { @event = "status", status = await window.Dispatcher.InvokeAsync(Status).Task },token);
        }
        catch (Exception e) when (e is OperationCanceledException or IOException or ObjectDisposedException)
        { if (!token.IsCancellationRequested) { Log.Information("VideoSlim status channel closed: {Reason}",e.Message); lifetime.Cancel(); pipe.Dispose(); } }
    }
    private async Task ExecuteAsync(string? command,JsonElement request,CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        switch (command)
        {
            case "dsp":
                if (engine is not IAudioDspEngine dsp) throw new NotSupportedException("DSP unavailable");
                var effects = request.GetProperty("settings").Deserialize<AudioDspSettings>(Json) ?? throw new InvalidDataException("Missing DSP");
                await dsp.SetDspAsync(AudioDspSettings.Validate(effects), token); break;
            case "status": break;
            case "open":
                vm.Error = null;
                await vm.OpenControlledFileAsync(request.GetProperty("path").GetString() ?? throw new InvalidDataException("Missing media path"),token);
                Focus(); break;
            case "playPause": vm.Error = null; await vm.PlayPauseControlledAsync(token); if (vm.Error is not null) throw new InvalidOperationException(vm.Error); break;
            case "stop": await vm.StopControlledAsync(token); break;
            case "seek": await vm.SeekAdvancedAsync(request.GetProperty("value").GetInt64(),token); break;
            case "rate": await engine.SetRateAsync(request.GetProperty("value").GetDouble(),token); break;
            case "volume": var volume = request.GetProperty("value").GetInt32(); if (volume is < 0 or > 100) throw new ArgumentOutOfRangeException(nameof(volume)); vm.Volume = volume; break;
            case "mute": vm.Muted = request.GetProperty("value").GetBoolean(); break;
            case "loadSubtitle":
                var expected = Path.GetFullPath(request.GetProperty("expectedMediaPath").GetString() ?? throw new InvalidDataException("Missing expected media"));
                if (vm.CurrentPath is null || !StringComparer.OrdinalIgnoreCase.Equals(Path.GetFullPath(vm.CurrentPath), expected))
                    throw new InvalidOperationException("재생 영상이 변경되어 자막을 적용하지 않았습니다.");
                var document = await subtitles.ReadAsync(request.GetProperty("path").GetString() ?? throw new InvalidDataException("Missing subtitle path"),token);
                await engine.LoadSubtitleForMediaAsync(expected, document.PlaybackPath ?? document.Path,token);
                break;
            case "dualCaption":
                var expectedCaptionMedia = Path.GetFullPath(request.GetProperty("expectedMediaPath").GetString() ?? throw new InvalidDataException("Missing expected media"));
                var frame = DualCaptionFrame.Validate(request.GetProperty("caption").Deserialize<DualCaptionFrame>(Json) ?? throw new InvalidDataException("Missing captions"));
                await engine.SetDualCaptionAsync(expectedCaptionMedia,frame.Enabled,() => window.Dispatcher.InvokeAsync(() => window.ApplyDualCaption(expectedCaptionMedia,frame)).Task,token);
                break;
            case "preferences": Focus(); window.ShowHostPreferences(); break;
            case "advanced": Focus(); window.ShowHostAdvanced(); break;
            case "focus": Focus(); break;
            default: throw new NotSupportedException("Unknown player command");
        }
    }
    private void Focus() { if (window.WindowState == WindowState.Minimized) window.WindowState = WindowState.Normal; window.Activate(); }
    public async ValueTask DisposeAsync()
    {
        if (disposed) return; disposed = true;
        lifetime.Cancel(); pipe.Dispose(); await run;
        lifetime.Dispose();
    }
}
