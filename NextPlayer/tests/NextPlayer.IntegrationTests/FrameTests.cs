using System.Diagnostics;
using NextPlayer.Infrastructure.FFmpeg;
using Xunit;
namespace NextPlayer.IntegrationTests;
public sealed class FrameTests
{
    private sealed class CancelProgress(CancellationTokenSource source) : IProgress<NextPlayer.Domain.Models.AnalysisProgress> { public void Report(NextPlayer.Domain.Models.AnalysisProgress value) { if (value.Frames >= 200) source.Cancel(); } }
    private static string Media(string file) => Path.Combine(Environment.GetEnvironmentVariable("NEXTPLAYER_MEDIA_DIR") ?? throw new InvalidOperationException("Run scripts/test.ps1"),file);
    [Theory]
    [InlineData("frames-cfr.mp4",false)]
    [InlineData("frames-vfr-offset.mp4",true)]
    public async Task FrameOrdinalMatchesKnownColorsIncludingBFramesVariablePtsAndNonzeroStart(string name,bool variable)
    {
        await using var process = new ToolProcess(); var tools = MediaTools.Locate(); var inspector = new MediaInspector(process,() => tools);
        var directory = Path.Combine(Path.GetTempPath(),"nextplayer-frames-" + Guid.NewGuid());
        try
        {
            var service = new FrameAnalysisService(process,() => tools,inspector,directory);
            await using (var session = await service.OpenAsync(Media(name),null,default))
            {
                Assert.Equal(6,session.Count); Assert.Equal(variable,session.VariableIntervals);
                if (variable) Assert.True(session.Media.StartSeconds >= 4.9);
                Assert.Equal(3,await session.FindKeyFrameAsync(0,1,default)); Assert.Equal(0,await session.FindKeyFrameAsync(3,-1,default));
                var stamps = new List<NextPlayer.Domain.Models.FrameStamp>();
                // Reverse and nonsequential requests catch accidental time/FPS seeking and stale cache reuse.
                foreach (long number in new long[] {5,0,3,1,4,2,5})
                {
                    var frame = await session.RenderAsync(number,default); Assert.Equal(number,frame.Frame.Number); stamps.Add(frame.Frame);
                    var png = Path.Combine(directory,"assert.png"); await File.WriteAllBytesAsync(png,frame.Png.ToArray());
                    var rgb = await process.RunAsync(tools.Ffmpeg,["-v","error","-i",png,"-vf","scale=1:1","-frames:v","1","-pix_fmt","rgb24","-f","rawvideo","pipe:1"],3,TimeSpan.FromSeconds(15),default);
                    Assert.Equal(3,rgb.Length); int primary = (int)(number % 3); Assert.True(rgb[primary] > 220,$"frame {number} RGB={string.Join(',',rgb)}");
                    Assert.True(rgb.Where((_,i) => i != primary).All(x => x < 35));
                    Assert.Equal(number,await session.FindTimeAsync(frame.Frame.Seconds+0.000001,default));
                }
                Assert.Contains(stamps,x => x.PictureType == "B");
                var cached = await session.RenderAsync(2,default); Assert.True(cached.Png.Length > 8);
                File.Delete(Path.Combine(directory,"assert.png"));
            }
            Assert.Empty(Directory.EnumerateDirectories(directory));
        }
        finally { if (Directory.Exists(directory)) Directory.Delete(directory,true); }
    }
    [Fact]
    public async Task CancelProcessAndAnalysisCleansOwnedResourcesAndDetectsChangedInput()
    {
        await using var process = new ToolProcess(); var tools = MediaTools.Locate(); using var cancel = new CancellationTokenSource(250);
        var clock = Stopwatch.StartNew();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => process.RunAsync(tools.Ffmpeg,["-v","error","-re","-f","lavfi","-i","sine=duration=60","-f","null","-"],1024,TimeSpan.FromMinutes(2),cancel.Token));
        Assert.True(clock.Elapsed < TimeSpan.FromSeconds(5));
        var root = Path.Combine(Path.GetTempPath(),"nextplayer-frame-cancel-" + Guid.NewGuid()); Directory.CreateDirectory(root);
        try
        {
            string input = Path.Combine(root,"copy.mp4"); File.Copy(Media("frames-cfr.mp4"),input);
            var inspector = new MediaInspector(process,() => tools); var service = new FrameAnalysisService(process,() => tools,inspector,Path.Combine(root,"cache"));
            await using (var session = await service.OpenAsync(input,null,default))
            {
                await session.RenderAsync(0,default); File.SetLastWriteTimeUtc(input,DateTime.UtcNow.AddMinutes(1));
                await Assert.ThrowsAsync<IOException>(() => session.RenderAsync(0,default));
            }
            using var canceled = new CancellationTokenSource(); canceled.Cancel();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => service.OpenAsync(input,null,canceled.Token));
            Assert.Empty(Directory.EnumerateDirectories(Path.Combine(root,"cache")));
            using var duringIndex = new CancellationTokenSource();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => service.OpenAsync(Media("sample.mp4"),new CancelProgress(duringIndex),duringIndex.Token));
            Assert.Empty(Directory.EnumerateDirectories(Path.Combine(root,"cache")));
        }
        finally { Directory.Delete(root,true); }
    }
}
