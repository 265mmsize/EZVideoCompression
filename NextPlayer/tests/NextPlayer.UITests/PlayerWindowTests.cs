using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows.Automation;
using Xunit;

[assembly: CollectionBehavior(DisableTestParallelization = true)]
namespace NextPlayer.UITests;

public sealed partial class PlayerWindowTests
{
    private static async Task CleanupDirectory(string directory)
    {
        for (int attempt = 0; attempt < 10; attempt++)
        {
            try { Directory.Delete(directory,true); return; }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { if (attempt == 9) Console.Error.WriteLine("UI diagnostics retained at " + directory + ": " + e.Message); else await Task.Delay(150); }
        }
    }
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] private static extern nint GetWindowLongPtr(nint window, int index);
    private static async Task Wait(Func<bool> condition, string message, int seconds = 15)
    {
        var until = DateTime.UtcNow.AddSeconds(seconds);
        while (DateTime.UtcNow < until) { if (condition()) return; await Task.Delay(75); }
        throw new TimeoutException(message);
    }
    private static AutomationElement Find(AutomationElement root, string id) => root.FindFirst(TreeScope.Descendants,
        new PropertyCondition(AutomationElement.AutomationIdProperty, id)) ?? throw new InvalidOperationException("Missing control: " + id);
    private static void Click(AutomationElement root, string id) => ((InvokePattern)Find(root, id).GetCurrentPattern(InvokePattern.Pattern)).Invoke();
    private static string Text(AutomationElement root, string id) => Find(root, id).Current.Name;
    private static Process Start(string exe, string data, params string[] paths)
    {
        var info = new ProcessStartInfo(exe) { UseShellExecute = false };
        if (File.Exists(Path.Combine(Path.GetDirectoryName(exe)!, "coreclr.dll")))
        {
            info.Environment.Remove("DOTNET_ROOT"); info.Environment.Remove("DOTNET_ROOT_X64");
        }
        info.ArgumentList.Add("--data-dir"); info.ArgumentList.Add(data);
        foreach (var path in paths) info.ArgumentList.Add(path);
        return Process.Start(info) ?? throw new InvalidOperationException("Process failed to start");
    }
    private static async Task<AutomationElement> Window(Process process)
    {
        AutomationElement? window = null;
        await Wait(() =>
        {
            if (process.HasExited) throw new InvalidOperationException("NextPlayer exited before showing its window");
            window = AutomationElement.RootElement.FindFirst(TreeScope.Children, new AndCondition(
                new PropertyCondition(AutomationElement.ProcessIdProperty, process.Id),
                new PropertyCondition(AutomationElement.AutomationIdProperty, "MainWindow")));
            return window is not null;
        }, "NextPlayer window did not appear", 30);
        return window!;
    }
    private static async Task Close(Process process)
    {
        if (process.HasExited) return;
        process.CloseMainWindow();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        await process.WaitForExitAsync(timeout.Token);
        Assert.Equal(0, process.ExitCode);
    }
    [Fact]
    public async Task RealWpfCommandsPlayMp4MkvSeekAudioFullscreenPlaylistAndRestoreSettings()
    {
        var exe = Environment.GetEnvironmentVariable("NEXTPLAYER_EXE") ?? throw new InvalidOperationException("Run scripts/test.ps1");
        var media = Environment.GetEnvironmentVariable("NEXTPLAYER_MEDIA_DIR")!;
        var directory = Path.Combine(Path.GetTempPath(), "nextplayer-ui-" + Guid.NewGuid()); Directory.CreateDirectory(directory);
        Process? process = null;
        try
        {
            process = Start(exe, directory, Path.Combine(media, "sample.mp4"), Path.Combine(media, "sample.mkv"), Path.Combine(media, "sample-vfr.mp4"));
            var root = await Window(process);
            await Wait(() => Text(root, "StateText") == "재생 중", "MP4 did not play");
            await Wait(() => System.Text.RegularExpressions.Regex.IsMatch(Text(root, "DiagnosticsText"), @"소리 디코딩 [1-9]\d*"), "Real audio decoding was not observed");
            await Wait(() => System.Text.RegularExpressions.Regex.IsMatch(Text(root, "DiagnosticsText"), @"오디오 출력 [1-9]\d*"), "Real audio output buffers were not observed");
            await Wait(() => System.Text.RegularExpressions.Regex.IsMatch(Text(root, "DiagnosticsText"), @"출력 프레임 [1-9]\d*"), "Rendered video frames were not observed");
            Click(root, "PlayPauseButton"); await Wait(() => Text(root, "StateText") == "일시정지", "Pause command failed");
            var volume = (RangeValuePattern)Find(root, "VolumeSlider").GetCurrentPattern(RangeValuePattern.Pattern); volume.SetValue(37);
            Click(root, "MuteButton");
            Assert.Equal(ToggleState.On, ((TogglePattern)Find(root, "MuteCheck").GetCurrentPattern(TogglePattern.Pattern)).Current.ToggleState);
            var seek = (RangeValuePattern)Find(root, "SeekSlider").GetCurrentPattern(RangeValuePattern.Pattern); seek.SetValue(6);
            Click(root, "PlayPauseButton"); await Wait(() => Text(root, "StateText") == "재생 중", "Resume command failed");
            await Wait(() => Text(root, "TimeText").StartsWith("00:00:06") || Text(root, "TimeText").StartsWith("00:00:07"), "Seek did not reach target");
            Click(root, "FullscreenButton");
            await Wait(() => (GetWindowLongPtr(process.MainWindowHandle, -16).ToInt64() & 0x00C00000) == 0, "Fullscreen style was not applied");
            var fullscreenBounds=root.Current.BoundingRectangle;
            SetCursorPos((int)(fullscreenBounds.Left+fullscreenBounds.Width/2),(int)(fullscreenBounds.Top+20));
            await Wait(()=>VisibleInProcess(process.Id,"FullscreenButton"),"Fullscreen controls did not appear");
            ((InvokePattern)FindInProcess(process.Id,"FullscreenButton")!.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
            await Wait(() => (GetWindowLongPtr(process.MainWindowHandle, -16).ToInt64() & 0x00C00000) != 0, "Fullscreen exit failed");
            Click(root, "NextButton"); await Wait(() => Text(root, "CurrentMediaText") == "sample.mkv" && Text(root, "StateText") == "재생 중", "MKV next playback failed");
            Click(root, "NextButton"); await Wait(() => Text(root, "CurrentMediaText") == "sample-vfr.mp4" && Text(root, "StateText") == "재생 중", "VFR next playback failed");
            await Wait(() => System.Text.RegularExpressions.Regex.IsMatch(Text(root, "DiagnosticsText"), @"출력 프레임 [1-9]\d*"), "VFR rendered frames were not observed");
            ((ValuePattern)Find(root, "SearchBox").GetCurrentPattern(ValuePattern.Pattern)).SetValue("mkv");
            await Task.Delay(250);
            Click(root, "ThemeButton");
            Click(root, "StopButton"); await Wait(() => Text(root, "StateText") == "정지", "Stop failed");
            await Close(process); process.Dispose(); process = null;
            using (var settings = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(directory, "settings.json"))))
            {
                Assert.Equal(37, settings.RootElement.GetProperty("Volume").GetInt32());
                Assert.True(settings.RootElement.GetProperty("Muted").GetBoolean());
                Assert.False(settings.RootElement.GetProperty("DarkTheme").GetBoolean());
            }
            Assert.True(File.Exists(Path.Combine(directory, "nextplayer.db")));
            process = Start(exe, directory); root = await Window(process);
            await Wait(() => Math.Abs(((RangeValuePattern)Find(root, "VolumeSlider").GetCurrentPattern(RangeValuePattern.Pattern)).Current.Value - 37) < 0.1, "Settings not restored");
            var playlist = Find(root, "Playlist");
            await Wait(() => playlist.FindAll(TreeScope.Children, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem)).Count == 3, "Playlist was not restored");
            var first = playlist.FindAll(TreeScope.Children, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem))[0];
            ((SelectionItemPattern)first.GetCurrentPattern(SelectionItemPattern.Pattern)).Select();
            Click(root, "PlaySelectedButton");
            await Wait(() => Text(root, "StateText") == "재생 중" && TimeSpan.Parse(Text(root, "TimeText").Split(" / ")[0]).TotalSeconds >= 5, "File playback position was not restored");
            await Close(process); process.Dispose(); process = null;
            process = Start(exe, Path.Combine(directory, "auto-next"), Path.Combine(media, "short.mp4"), Path.Combine(media, "sample.wav"));
            root = await Window(process);
            await Wait(() => Text(root, "CurrentMediaText") == "sample.wav" && Text(root, "StateText") == "재생 중", "Automatic next file after EOF failed");
            await Wait(() => Text(root, "DiagnosticsText").StartsWith("영상 0") && System.Text.RegularExpressions.Regex.IsMatch(Text(root, "DiagnosticsText"), @"오디오 출력 [1-9]\d*"), "Audio-only WAV playback was not observed");
            await Close(process); process.Dispose(); process = null;
        }
        finally
        {
            if (process is not null) { if (!process.HasExited) { process.Kill(entireProcessTree: true); await process.WaitForExitAsync(); } process.Dispose(); }
            await CleanupDirectory(directory);
        }
    }
}
