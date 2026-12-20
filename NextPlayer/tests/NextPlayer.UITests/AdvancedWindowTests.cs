using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Windows.Automation;
using Xunit;
namespace NextPlayer.UITests;
public sealed partial class PlayerWindowTests
{
    private static void Set(AutomationElement root,string id,string value) => ((ValuePattern)Find(root,id).GetCurrentPattern(ValuePattern.Pattern)).SetValue(value);
    private static string Value(AutomationElement root,string id) => ((ValuePattern)Find(root,id).GetCurrentPattern(ValuePattern.Pattern)).Current.Value;
    private static void Tab(AutomationElement root,string name)
    { var tab = root.FindFirst(TreeScope.Descendants,new AndCondition(new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.TabItem),new PropertyCondition(AutomationElement.NameProperty,name))) ?? throw new InvalidOperationException("Missing tab " + name); ((SelectionItemPattern)tab.GetCurrentPattern(SelectionItemPattern.Pattern)).Select(); }
    [Fact]
    public async Task AdvancedControlsDriveRealPlaybackPersistBookmarksLoadSubtitlesAndDecodeFrames()
    {
        var exe = Environment.GetEnvironmentVariable("NEXTPLAYER_EXE")!; var media = Environment.GetEnvironmentVariable("NEXTPLAYER_MEDIA_DIR")!;
        var directory = Path.Combine(Path.GetTempPath(),"nextplayer-advanced-ui-" + Guid.NewGuid()); Directory.CreateDirectory(directory); Process? process = null;
        try
        {
            process = Start(exe,directory,Path.Combine(media,"sample.mp4")); var main = await Window(process);
            await Wait(() => Text(main,"StateText") == "재생 중","Playback did not start");
            Click(main,"AdvancedButton"); AutomationElement? advanced = null;
            await Wait(() => { advanced = main.FindFirst(TreeScope.Descendants,new AndCondition(new PropertyCondition(AutomationElement.ProcessIdProperty,process.Id),new PropertyCondition(AutomationElement.AutomationIdProperty,"AdvancedWindow"))); return advanced is not null; },"Advanced window missing");
            var root = advanced!;
            async Task Ready(string id) => await Wait(() => root.FindFirst(TreeScope.Descendants,new PropertyCondition(AutomationElement.AutomationIdProperty,id)) is { } control && control.Current.IsEnabled,"Advanced operation stuck",30);
            await Ready("ApplyRate"); Set(root,"RateInput","1.5"); Click(root,"ApplyRate"); await Ready("ApplyRate"); Assert.Contains("1.5x",Text(root,"AdvancedStatus"));
            Set(root,"PresetsInput","0.7,1,2.5"); Click(root,"SaveRatePresets"); await Ready("SaveRatePresets"); Assert.DoesNotContain("오류",Text(root,"AdvancedStatus"));
            Set(root,"LoopA","1"); Set(root,"LoopB","3"); Click(root,"EnableLoop"); await Ready("EnableLoop"); Assert.Contains("반복 중",Text(root,"AdvancedStatus"));
            Click(root,"DisableLoop"); await Ready("DisableLoop");
            Tab(root,"북마크"); Set(root,"BookmarkName","검사 지점"); Click(root,"AddBookmark"); await Ready("AddBookmark");
            var list = Find(root,"Bookmarks"); await Wait(() => list.FindAll(TreeScope.Children,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.ListItem)).Count == 1,"Bookmark not added");
            var mark = list.FindAll(TreeScope.Children,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.ListItem))[0]; ((SelectionItemPattern)mark.GetCurrentPattern(SelectionItemPattern.Pattern)).Select();
            Set(root,"BookmarkName","수정 지점"); Click(root,"RenameBookmark"); await Ready("RenameBookmark"); Assert.DoesNotContain("오류",Text(root,"AdvancedStatus"));
            Tab(root,"오디오 / 자막"); Click(root,"FindSubtitle"); await Ready("FindSubtitle"); Assert.Contains("SRT",Text(root,"AdvancedStatus"));
            Set(root,"SubtitleDelayInput","250"); Click(root,"SubtitleDelay"); await Ready("SubtitleDelay"); Assert.DoesNotContain("오류",Text(root,"AdvancedStatus"));
            Tab(root,"미디어 정보"); Click(root,"ReadMediaInfo"); await Ready("ReadMediaInfo"); Assert.Contains("h264",Value(root,"MediaDetails"));
            Tab(root,"정밀 프레임 분석"); Click(root,"StartFrameAnalysis"); await Ready("StartFrameAnalysis"); Assert.Contains("PTS",Text(root,"FrameLabel"));
            Set(root,"FrameInput","5"); Click(root,"GoToFrame"); await Ready("GoToFrame"); Assert.StartsWith("5 /",Text(root,"FrameLabel"));
            Click(root,"PreviousFrame"); await Ready("PreviousFrame"); Assert.StartsWith("4 /",Text(root,"FrameLabel"));
            Click(root,"NextFrame"); await Ready("NextFrame"); Assert.StartsWith("5 /",Text(root,"FrameLabel"));
            Assert.Equal("일시정지",Text(main,"StateText"));
            ((WindowPattern)root.GetCurrentPattern(WindowPattern.Pattern)).Close(); await Close(process); process.Dispose(); process = null;
            using (var settings = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(directory,"settings.json")))) Assert.Equal(new double[] {0.7,1,2.5},settings.RootElement.GetProperty("RatePresets").EnumerateArray().Select(x => x.GetDouble()).ToArray());
            Assert.Empty(Directory.EnumerateDirectories(Path.Combine(directory,"frame-cache"))); Assert.Empty(Directory.EnumerateFiles(Path.Combine(directory,"subtitle-cache")));
            process = Start(exe,directory,Path.Combine(media,"sample.mp4")); main = await Window(process); await Wait(() => Text(main,"StateText") == "재생 중","Reopen failed"); Click(main,"AdvancedButton");
            await Wait(() => { advanced = main.FindFirst(TreeScope.Descendants,new AndCondition(new PropertyCondition(AutomationElement.ProcessIdProperty,process.Id),new PropertyCondition(AutomationElement.AutomationIdProperty,"AdvancedWindow"))); return advanced is not null; },"Reopened advanced missing"); root = advanced!;
            await Ready("ApplyRate"); Tab(root,"북마크");
            Assert.Single(Find(root,"Bookmarks").FindAll(TreeScope.Children,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.ListItem)).Cast<AutomationElement>());
            Tab(root,"정밀 프레임 분석"); Click(root,"StartFrameAnalysis");
            await Close(process); process.Dispose(); process = null;
            if (Directory.Exists(Path.Combine(directory,"frame-cache"))) Assert.Empty(Directory.EnumerateDirectories(Path.Combine(directory,"frame-cache")));
        }
        finally { if (process is not null) { if (!process.HasExited) { process.Kill(true); await process.WaitForExitAsync(); } process.Dispose(); } await CleanupDirectory(directory); }
    }
}
