using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows;
using System.Windows.Automation;
using Xunit;

namespace NextPlayer.UITests;

public sealed partial class PlayerWindowTests
{
    [DllImport("user32.dll")] private static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(nint window);
    [DllImport("user32.dll")] private static extern void keybd_event(byte key, byte scan, uint flags, nuint extra);
    [DllImport("user32.dll")] private static extern bool GetCursorPos(out PointerPosition point);
    [StructLayout(LayoutKind.Sequential)] private struct PointerPosition { public int X, Y; }
    private delegate bool ChildWindowCallback(nint window, nint data);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(nint parent, ChildWindowCallback callback, nint data);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetClassName(nint window, StringBuilder name, int capacity);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(nint window, out NativeRect rect);
    [DllImport("user32.dll")] private static extern nint MonitorFromWindow(nint window, uint flags);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern bool GetMonitorInfo(nint monitor, ref MonitorInfo info);
    [StructLayout(LayoutKind.Sequential)] private struct NativeRect { public int Left,Top,Right,Bottom; public Rect Bounds => new(Left,Top,Right-Left,Bottom-Top); }
    [StructLayout(LayoutKind.Sequential)] private struct MonitorInfo { public int Size; public NativeRect Monitor, Work; public uint Flags; }
    private static Rect NativeVideoBounds(Process process)
    {
        Rect result=Rect.Empty;
        EnumChildWindows(process.MainWindowHandle,(window,_)=>{
            var name=new StringBuilder(64); GetClassName(window,name,name.Capacity);
            if(!name.ToString().Equals("static",StringComparison.OrdinalIgnoreCase)) return true;
            GetWindowRect(window,out var rect); result=rect.Bounds; return false;
        },0);
        if(result.IsEmpty)throw new InvalidOperationException("Native video HWND missing");
        return result;
    }
    private static AutomationElement? FindInProcess(int processId, string id)
    {
        foreach (AutomationElement window in AutomationElement.RootElement.FindAll(TreeScope.Children,
            new PropertyCondition(AutomationElement.ProcessIdProperty, processId)))
        {
            var element = window.FindFirst(TreeScope.Descendants,
                new PropertyCondition(AutomationElement.AutomationIdProperty, id));
            if (element is not null) return element;
        }
        return null;
    }
    private static bool VisibleInProcess(int processId, string id) => FindInProcess(processId, id) is { } element && !element.Current.IsOffscreen;
    private static void Key(Process process, int code)
    { SetForegroundWindow(process.MainWindowHandle); keybd_event((byte)code,0,0,0); keybd_event((byte)code,0,2,0); }

    private static void CaptureFullscreen(Rect bounds,string name)
    {
        var directory=Environment.GetEnvironmentVariable("NEXTPLAYER_SCREENSHOT_DIR");
        if(string.IsNullOrEmpty(directory))return;
        Directory.CreateDirectory(directory);
        var file=Path.Combine(directory,name+".png").Replace("'","''");
        var script=$"Add-Type -AssemblyName System.Drawing; $image=[Drawing.Bitmap]::new({(int)bounds.Width},{(int)bounds.Height}); $graphics=[Drawing.Graphics]::FromImage($image); try {{$graphics.CopyFromScreen({(int)bounds.Left},{(int)bounds.Top},0,0,$image.Size); $image.Save('{file}')}} finally {{$graphics.Dispose();$image.Dispose()}}";
        var start=new ProcessStartInfo(Path.Combine(Environment.GetEnvironmentVariable("SystemRoot")??"C:/Windows","System32/WindowsPowerShell/v1.0/powershell.exe")) {UseShellExecute=false,CreateNoWindow=true};
        start.ArgumentList.Add("-NoProfile");start.ArgumentList.Add("-EncodedCommand");start.ArgumentList.Add(Convert.ToBase64String(Encoding.Unicode.GetBytes(script)));
        using var capture=Process.Start(start)!;
        Assert.True(capture.WaitForExit(10000));Assert.Equal(0,capture.ExitCode);
    }

    [Fact]
    public async Task FullscreenFillsViewportHidesChromeAndShowsInteractiveOverlaysOnPointerMovement()
    {
        var exe = Environment.GetEnvironmentVariable("NEXTPLAYER_EXE")!;
        var media = Environment.GetEnvironmentVariable("NEXTPLAYER_MEDIA_DIR")!;
        var data = Path.Combine(Path.GetTempPath(), "nextplayer-fullscreen-" + Guid.NewGuid());
        Directory.CreateDirectory(data);
        Process? process = null;
        GetCursorPos(out var pointer);
        try
        {
            process = Start(exe, data, Path.Combine(media, "sample.mp4"));
            var main = await Window(process);
            await Wait(() => Text(main, "StateText") == "재생 중", "Playback did not start");
            var normalBounds = main.Current.BoundingRectangle;
            SetCursorPos((int)(normalBounds.Left + normalBounds.Width / 2), (int)(normalBounds.Top + normalBounds.Height / 2));
            Click(main, "FullscreenButton");
            await Wait(() => (GetWindowLongPtr(process.MainWindowHandle, -16).ToInt64() & 0x00C00000) == 0, "Fullscreen did not enter");
            await Wait(() => !VisibleInProcess(process.Id, "PlayPauseButton"), "Fullscreen controls still reserve/occupy the screen", 5);
            var bounds = main.Current.BoundingRectangle;
            var videoBounds = NativeVideoBounds(process);
            var monitor=new MonitorInfo {Size=Marshal.SizeOf<MonitorInfo>()};
            Assert.True(GetMonitorInfo(MonitorFromWindow(process.MainWindowHandle,2),ref monitor));
            Assert.InRange(Math.Abs(bounds.Width-monitor.Monitor.Bounds.Width),0,2);
            Assert.InRange(Math.Abs(bounds.Height-monitor.Monitor.Bounds.Height),0,2);
            Assert.InRange(Math.Abs(videoBounds.Width - bounds.Width), 0, 2);
            Assert.InRange(Math.Abs(videoBounds.Height - bounds.Height), 0, 2);
            SetCursorPos((int)(bounds.Left + bounds.Width / 2 + 20), (int)(bounds.Top + bounds.Height / 2));
            await Wait(() => VisibleInProcess(process.Id, "PlayPauseButton") && VisibleInProcess(process.Id, "FullscreenButton"), "Hover did not reveal both controls");
            Assert.Equal(videoBounds, NativeVideoBounds(process));
            ((InvokePattern)FindInProcess(process.Id, "PlayPauseButton")!.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
            await Wait(() => FindInProcess(process.Id, "StateText")?.Current.Name == "일시정지", "Overlay command did not pause");
            ((RangeValuePattern)FindInProcess(process.Id,"SeekSlider")!.GetCurrentPattern(RangeValuePattern.Pattern)).SetValue(6);
            await Wait(()=>FindInProcess(process.Id,"TimeText")?.Current.Name.StartsWith("00:00:06")==true,"Overlay seek failed");
            ((RangeValuePattern)FindInProcess(process.Id,"VolumeSlider")!.GetCurrentPattern(RangeValuePattern.Pattern)).SetValue(37);
            Assert.Equal(37,((RangeValuePattern)FindInProcess(process.Id,"VolumeSlider")!.GetCurrentPattern(RangeValuePattern.Pattern)).Current.Value);
            Key(process,0x20);
            await Wait(()=>FindInProcess(process.Id,"StateText")?.Current.Name=="재생 중","Fullscreen keyboard play failed");
            Key(process,0x20);
            await Wait(()=>FindInProcess(process.Id,"StateText")?.Current.Name=="일시정지","Fullscreen keyboard pause failed");
            ((InvokePattern)FindInProcess(process.Id,"PlaylistToggleButton")!.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
            await Wait(()=>VisibleInProcess(process.Id,"SearchBox"),"Fullscreen playlist overlay missing");
            Assert.Equal(videoBounds,NativeVideoBounds(process));
            ((InvokePattern)FindInProcess(process.Id,"PlaylistToggleButton")!.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
            await Wait(()=>!VisibleInProcess(process.Id,"SearchBox"),"Fullscreen playlist did not close");
            var button = FindInProcess(process.Id, "PlayPauseButton")!.Current.BoundingRectangle;
            SetCursorPos((int)(button.Left + button.Width / 2), (int)(button.Top + button.Height / 2));
            await Task.Delay(2800);
            Assert.True(VisibleInProcess(process.Id, "PlayPauseButton"));
            CaptureFullscreen(bounds,"fullscreen-controls-visible");
            SetCursorPos((int)(bounds.Left + bounds.Width / 2), (int)(bounds.Top + bounds.Height / 2));
            await Wait(() => !VisibleInProcess(process.Id, "PlayPauseButton"), "Idle controls did not hide", 5);
            Assert.Equal(videoBounds, NativeVideoBounds(process));
            CaptureFullscreen(bounds,"fullscreen-controls-hidden");
            Key(process, 0x1B);
            await Wait(() => (GetWindowLongPtr(process.MainWindowHandle, -16).ToInt64() & 0x00C00000) != 0, "Esc did not exit fullscreen");
            Assert.True(VisibleInProcess(process.Id, "PlayPauseButton"));
            Assert.InRange(Math.Abs(main.Current.BoundingRectangle.Width - normalBounds.Width), 0, 2);
            Assert.InRange(Math.Abs(main.Current.BoundingRectangle.Height - normalBounds.Height), 0, 2);
            Assert.True(VisibleInProcess(process.Id,"SearchBox"));
            Key(process,0x7A);
            await Wait(() => (GetWindowLongPtr(process.MainWindowHandle, -16).ToInt64() & 0x00C00000) == 0,"Repeated fullscreen entry failed");
            await Close(process); process.Dispose(); process = null;
            using var settings=System.Text.Json.JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(data,"settings.json")));
            Assert.True(settings.RootElement.GetProperty("PlaylistVisible").GetBoolean());
            Assert.InRange(Math.Abs(settings.RootElement.GetProperty("WindowWidth").GetDouble()-normalBounds.Width),0,2);
        }
        finally
        {
            SetCursorPos(pointer.X, pointer.Y);
            if (process is not null) { if (!process.HasExited) { process.Kill(entireProcessTree: true); await process.WaitForExitAsync(); } process.Dispose(); }
            await CleanupDirectory(data);
        }
    }
}
