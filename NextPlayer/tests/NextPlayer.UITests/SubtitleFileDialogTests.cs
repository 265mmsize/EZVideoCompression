using System.Diagnostics;
using System.IO;
using System.Windows.Automation;
using Xunit;

namespace NextPlayer.UITests;

public sealed partial class PlayerWindowTests
{
    [Fact]
    public async Task SubtitlePickerStartsInTheCurrentVideoFolder()
    {
        var directory = Path.Combine(Path.GetTempPath(),"nextplayer-subtitle-folder-" + Guid.NewGuid());
        var media = Path.Combine(directory,"별도 영상 폴더");
        Directory.CreateDirectory(media);
        var source = Path.Combine(media,"movie.mp4");
        File.Copy(Path.Combine(Environment.GetEnvironmentVariable("NEXTPLAYER_MEDIA_DIR")!,"sample.mp4"),source);
        await File.WriteAllTextAsync(Path.Combine(media,"context-only.srt"),"1\n00:00:00,000 --> 00:00:20,000\nFolder context subtitle\n");
        Process? process = null;
        try
        {
            process = Start(Environment.GetEnvironmentVariable("NEXTPLAYER_EXE")!,Path.Combine(directory,"data"),source);
            var main = await Window(process);
            await Wait(() => Find(main,"AdvancedButton").Current.IsEnabled,"Playback not ready",30);
            Click(main,"AdvancedButton");
            AutomationElement? advanced = null;
            await Wait(() => (advanced = main.FindFirst(TreeScope.Descendants,new PropertyCondition(AutomationElement.AutomationIdProperty,"AdvancedWindow"))) is not null,"Advanced missing");
            Tab(advanced!,"오디오 / 자막");
            await Wait(() => Find(advanced!,"OpenSubtitle").Current.IsEnabled,"Subtitle controls not ready");
            var open = Task.Run(() => Click(advanced!,"OpenSubtitle"));
            AutomationElement? dialog = null;
            await Wait(() => (dialog = AutomationElement.RootElement.FindFirst(TreeScope.Descendants,new AndCondition(new PropertyCondition(AutomationElement.ProcessIdProperty,process.Id),new PropertyCondition(AutomationElement.NameProperty,"자막 파일 열기"),new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Window)))) is not null,"Subtitle picker missing");
            var name = Find(dialog!,"1148");
            if (!name.TryGetCurrentPattern(ValuePattern.Pattern,out var pattern))
            {
                name = name.FindFirst(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Edit)) ?? throw new InvalidOperationException("Filename edit missing");
                pattern = name.GetCurrentPattern(ValuePattern.Pattern);
            }
            ((ValuePattern)pattern).SetValue("context-only.srt");
            Click(dialog!,"1");
            await open.WaitAsync(TimeSpan.FromSeconds(15));
            await Wait(() => Text(advanced!,"AdvancedStatus").Contains("SRT /"),"Relative subtitle was not loaded from the current video folder",30);
            var advancedWindow = advanced!;
            ((WindowPattern)advancedWindow.GetCurrentPattern(WindowPattern.Pattern)).Close();
            await Close(process);
            process.Dispose(); process = null;
        }
        finally
        {
            if(process is not null) { if(!process.HasExited) { process.Kill(true); await process.WaitForExitAsync(); } process.Dispose(); }
            await CleanupDirectory(directory);
        }
    }
}
