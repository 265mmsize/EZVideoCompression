using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Windows.Automation;
using Xunit;
namespace NextPlayer.UITests;

public sealed partial class PlayerWindowTests
{
    [Fact]
    public async Task EnabledDspPlaysRealVideoAndNativePreferencesPersist()
    {
        var directory = Path.Combine(Path.GetTempPath(), "hongs-dsp-ui-" + Guid.NewGuid());
        Directory.CreateDirectory(directory); Process? process = null;
        var media = Environment.GetEnvironmentVariable("NEXTPLAYER_MEDIA_DIR")!;
        try
        {
            await File.WriteAllTextAsync(Path.Combine(directory, "settings.json"), "{\"Version\":1,\"Dsp\":{\"Enabled\":true,\"Voice\":true,\"CeilingDb\":-12}}");
            process = Start(Environment.GetEnvironmentVariable("NEXTPLAYER_EXE")!, directory, Path.Combine(media, "sample.mp4"), Path.Combine(media, "sample.mkv"));
            var root = await Window(process);
            await Wait(() => Text(root, "StateText") == "재생 중", "DSP video did not start");
            await Wait(() => System.Text.RegularExpressions.Regex.IsMatch(Text(root, "DiagnosticsText"), @"오디오 출력 [1-9]\d*"), "PCM output missing");
            await Wait(() => System.Text.RegularExpressions.Regex.IsMatch(Text(root, "DiagnosticsText"), @"출력 프레임 [1-9]\d*"), "Real video frames missing");
            Click(root, "NextButton");
            await Wait(() => Text(root, "CurrentMediaText") == "sample.mkv" && Text(root, "StateText") == "재생 중", "DSP MKV transition failed");
            Click(root, "PreferencesButton");
            AutomationElement? preferences = null;
            await Wait(() => { preferences = root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.AutomationIdProperty, "PreferencesWindow")); return preferences is not null; }, "DSP preferences missing");
            SelectCategory(preferences!, "오디오");
            var toggle = (TogglePattern)Find(preferences!, "DspEnabled").GetCurrentPattern(TogglePattern.Pattern);
            Assert.Equal(ToggleState.On, toggle.Current.ToggleState); toggle.Toggle();
            Click(preferences!, "PreferencesApply");
            await Wait(() => Text(preferences!, "PreferencesStatus").Contains("저장하고 적용"), "DSP preferences did not apply");
            Click(preferences!, "PreferencesCancel");
            await Close(process); process.Dispose(); process = null;
            using var saved = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(directory, "settings.json")));
            Assert.False(saved.RootElement.GetProperty("Dsp").GetProperty("Enabled").GetBoolean());
        }
        finally
        {
            if (process is not null) { if (!process.HasExited) { process.Kill(true); await process.WaitForExitAsync(); } process.Dispose(); }
            await CleanupDirectory(directory);
        }
    }
}
