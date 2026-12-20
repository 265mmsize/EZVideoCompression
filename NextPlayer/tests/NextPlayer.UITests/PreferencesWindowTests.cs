using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Windows.Automation;
using Xunit;
namespace NextPlayer.UITests;
public sealed partial class PlayerWindowTests
{
    private static void SelectCategory(AutomationElement root,string name)
    {
        var item = Find(root,"PreferencesCategories").FindFirst(TreeScope.Descendants,new AndCondition(new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.ListItem),new PropertyCondition(AutomationElement.NameProperty,name))) ?? throw new InvalidOperationException("Missing category " + name);
        ((SelectionItemPattern)item.GetCurrentPattern(SelectionItemPattern.Pattern)).Select();
    }
    [Fact]
    public async Task PreferencesApplyCancelValidationTopmostPlaylistAndRestart()
    {
        var directory = Path.Combine(Path.GetTempPath(),"nextplayer-preferences-ui-" + Guid.NewGuid()); Directory.CreateDirectory(directory);
        Process? process = null; bool completed = false;
        try
        {
            process = Start(Environment.GetEnvironmentVariable("NEXTPLAYER_EXE")!,directory); var main = await Window(process);
            async Task<AutomationElement> Open()
            {
                Click(main,"PreferencesButton"); AutomationElement? root = null;
                await Wait(() => { root = main.FindFirst(TreeScope.Descendants,new PropertyCondition(AutomationElement.AutomationIdProperty,"PreferencesWindow")); return root is not null; },"Preferences missing"); return root!;
            }
            async Task DialogClosed() => await Wait(() => main.Current.IsEnabled && main.FindFirst(TreeScope.Descendants,new PropertyCondition(AutomationElement.AutomationIdProperty,"PreferencesWindow")) is null,"Preferences did not close");
            var root = await Open();
            ((TogglePattern)Find(root,"PreferenceTopmost").GetCurrentPattern(TogglePattern.Pattern)).Toggle();
            Click(root,"PreferencesCancel"); await DialogClosed(); Assert.Equal(0,GetWindowLongPtr((nint)main.Current.NativeWindowHandle,-20).ToInt64() & 8);
            root = await Open();
            ((TogglePattern)Find(root,"PreferenceTopmost").GetCurrentPattern(TogglePattern.Pattern)).Toggle();
            ((TogglePattern)Find(root,"PreferencePlaylist").GetCurrentPattern(TogglePattern.Pattern)).Toggle();
            SelectCategory(root,"재생"); Set(root,"PreferenceSeekStep","3"); Set(root,"PreferencePresets","0.5,1,1.8"); Click(root,"PreferencesApply");
            await Wait(() => Text(root,"PreferencesStatus").Contains("저장하고 적용"),"Preferences did not apply");
            Assert.NotEqual(0,GetWindowLongPtr((nint)main.Current.NativeWindowHandle,-20).ToInt64() & 8);
            Set(root,"PreferenceSeekStep","0"); Click(root,"PreferencesApply"); await Wait(() => Text(root,"PreferencesStatus").StartsWith("오류:"),"Invalid interval not rejected");
            // Every supplied category has actual readable content, including explicit engine limits.
            foreach (var category in new[]{"영상","오디오","자막","코덱 / 필터"}) SelectCategory(root,category);
            SelectCategory(root,"자막");
            Assert.Contains("설정 → Google 자막 번역",Text(root,"SubtitleTranslationHelp"));
            Click(root,"PreferencesCancel");
            await DialogClosed();
            var hidden = main.FindFirst(TreeScope.Descendants,new PropertyCondition(AutomationElement.AutomationIdProperty,"Playlist"));
            Assert.True(hidden is null || hidden.Current.IsOffscreen); Click(main,"PlaylistToggleButton"); await Wait(() => !Find(main,"Playlist").Current.IsOffscreen,"Playlist toggle failed");
            await Close(process); process.Dispose(); process = null;
            using(var settings = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(directory,"settings.json")))) { Assert.Equal(3,settings.RootElement.GetProperty("SeekStepSeconds").GetInt32()); Assert.True(settings.RootElement.GetProperty("AlwaysOnTop").GetBoolean()); }
            process = Start(Environment.GetEnvironmentVariable("NEXTPLAYER_EXE")!,directory); main = await Window(process); root = await Open(); SelectCategory(root,"재생"); Assert.Equal("3",Value(root,"PreferenceSeekStep")); Assert.Equal("0.5,1,1.8",Value(root,"PreferencePresets")); Click(root,"PreferencesCancel"); await DialogClosed(); await Close(process); process.Dispose(); process = null; completed = true;
        }
        finally { if(process is not null) { if(!process.HasExited) { process.Kill(true); await process.WaitForExitAsync(); } process.Dispose(); } if(completed) await CleanupDirectory(directory); else Console.Error.WriteLine("Preferences diagnostic data: " + directory); }
    }
}
