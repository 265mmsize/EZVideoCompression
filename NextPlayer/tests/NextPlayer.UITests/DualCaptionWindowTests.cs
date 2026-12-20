using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using System.Windows.Automation;
using Xunit;

namespace NextPlayer.UITests;

public sealed partial class PlayerWindowTests
{
    [Fact]
    public async Task ControlledDualCaptionsStayInsideNormalAndFullscreenViewportAndClearOnSourceChange()
    {
        var exe = Environment.GetEnvironmentVariable("NEXTPLAYER_EXE") ?? throw new InvalidOperationException("NEXTPLAYER_EXE required");
        var media = Environment.GetEnvironmentVariable("NEXTPLAYER_MEDIA_DIR") ?? throw new InvalidOperationException("NEXTPLAYER_MEDIA_DIR required");
        var directory = Path.Combine(Path.GetTempPath(),"nextplayer-dual-ui-"+Guid.NewGuid());
        Directory.CreateDirectory(directory); Process? process = null;
        var pipeName="videoslim-nextplayer-"+Guid.NewGuid().ToString("N");
        using var deadline=new CancellationTokenSource(TimeSpan.FromSeconds(70));
        try
        {
            process=Start(exe,directory,"--videoslim-pipe",pipeName);
            var main=await Window(process);
            var nativeMain=(nint)main.Current.NativeWindowHandle;
            await using var pipe=new NamedPipeClientStream(".",pipeName,PipeDirection.InOut,PipeOptions.Asynchronous);
            await pipe.ConnectAsync(20000,deadline.Token);
            using var reader=new StreamReader(pipe,new UTF8Encoding(false,true),false,4096,leaveOpen:true);
            await using var writer=new StreamWriter(pipe,new UTF8Encoding(false),4096,leaveOpen:true){AutoFlush=true,NewLine="\n"};
            using(var ready=JsonDocument.Parse(await reader.ReadLineAsync(deadline.Token)??throw new EndOfStreamException()))
                Assert.Equal("ready",ready.RootElement.GetProperty("event").GetString());
            async Task<JsonElement> Command(string command,params (string Name,object Value)[] values)
            {
                var id=Guid.NewGuid().ToString(); var message=new Dictionary<string,object>{{"id",id},{"command",command}};
                foreach(var value in values)message[value.Name]=value.Value;
                await writer.WriteLineAsync(JsonSerializer.Serialize(message));
                while(await reader.ReadLineAsync(deadline.Token) is {} line)
                {
                    using var document=JsonDocument.Parse(line);
                    if(document.RootElement.TryGetProperty("id",out var request)&&request.GetString()==id)return document.RootElement.Clone();
                }
                throw new EndOfStreamException();
            }
            async Task Playing()
            {
                for(;;){var response=await Command("status");if(response.GetProperty("status").GetProperty("state").GetString()=="Playing")return;await Task.Delay(75,deadline.Token);}
            }
            var source=Path.GetFullPath(Path.Combine(media,"sample.mp4"));
            var next=Path.GetFullPath(Path.Combine(media,"sample.mkv"));
            Assert.True((await Command("open",("path",source))).GetProperty("ok").GetBoolean());
            await Playing();
            object Caption(string primary,string secondary,bool enabled=true)=>new{primary,secondary,primaryX=0,primaryY=0,secondaryX=100,secondaryY=100,fontSize=28,enabled};
            Assert.True((await Command("dualCaption",("expectedMediaPath",source),("caption",Caption("ORIGINAL TEST","번역 자막 TEST")))).GetProperty("ok").GetBoolean());
            await Wait(()=>FindInProcess(process.Id,"PrimaryCaption")?.Current.Name=="ORIGINAL TEST"&&FindInProcess(process.Id,"SecondaryCaption")?.Current.Name=="번역 자막 TEST","Dual captions did not appear");
            void Bounds()
            {
                System.Windows.Rect viewport=System.Windows.Rect.Empty;
                var classes=new List<string>();
                EnumChildWindows(nativeMain,(handle,_)=>{var name=new StringBuilder(128);GetClassName(handle,name,name.Capacity);classes.Add(name.ToString());if(name.ToString().Equals("static",StringComparison.OrdinalIgnoreCase)){GetWindowRect(handle,out var rectangle);viewport=rectangle.Bounds;return false;}return true;},0);
                Assert.False(viewport.IsEmpty,"Native video HWND missing under MainWindow: "+string.Join(',',classes));
                foreach(var id in new[]{"PrimaryCaption","SecondaryCaption"})
                {
                    var box=FindInProcess(process.Id,id)!.Current.BoundingRectangle;
                    Assert.InRange(box.Left,viewport.Left,viewport.Right);Assert.InRange(box.Top,viewport.Top,viewport.Bottom);
                    Assert.True(box.Right<=viewport.Right+2&&box.Bottom<=viewport.Bottom+2,$"{id} overflow: {box} in {viewport}");
                }
            }
            bool CaptionsInViewport() { try { Bounds(); return true; } catch (Xunit.Sdk.XunitException) { return false; } }
            Bounds();
            Click(main,"FullscreenButton");
            await Wait(()=>(GetWindowLongPtr(nativeMain,-16).ToInt64()&0x00C00000)==0,"Fullscreen did not enter");
            await Wait(CaptionsInViewport,"Caption geometry did not settle inside the video viewport");
            SetForegroundWindow(nativeMain); keybd_event(0x1B,0,0,0);keybd_event(0x1B,0,2,0);
            await Wait(()=>(GetWindowLongPtr(nativeMain,-16).ToInt64()&0x00C00000)!=0,"Fullscreen did not exit");
            ((TransformPattern)main.GetCurrentPattern(TransformPattern.Pattern)).Resize(850,560);
            await Task.Delay(250,deadline.Token);Bounds();
            Assert.True((await Command("open",("path",next))).GetProperty("ok").GetBoolean());await Playing();
            bool Empty(string id){var element=FindInProcess(process.Id,id);return element is null||element.Current.IsOffscreen||string.IsNullOrEmpty(element.Current.Name);}
            await Wait(()=>Empty("PrimaryCaption")&&Empty("SecondaryCaption"),"Old captions survived media switch");
            Assert.False((await Command("dualCaption",("expectedMediaPath",source),("caption",Caption("WRONG SOURCE","WRONG SOURCE")))).GetProperty("ok").GetBoolean());
            Assert.True((await Command("dualCaption",("expectedMediaPath",next),("caption",Caption("NEW SOURCE","새 영상")))).GetProperty("ok").GetBoolean());
            await Wait(()=>FindInProcess(process.Id,"PrimaryCaption")?.Current.Name=="NEW SOURCE","New captions missing");
            Assert.True((await Command("stop")).GetProperty("ok").GetBoolean());
            await Wait(()=>Empty("PrimaryCaption")&&Empty("SecondaryCaption"),"Captions survived stop");
            await Command("close");await process.WaitForExitAsync(deadline.Token);Assert.Equal(0,process.ExitCode);
        }
        finally
        {
            if(process is not null&&!process.HasExited){process.Kill(entireProcessTree:true);await process.WaitForExitAsync();}process?.Dispose();
            var target=Path.GetFullPath(directory);if(Path.GetDirectoryName(target)!=Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar)||!Path.GetFileName(target).StartsWith("nextplayer-dual-ui-",StringComparison.Ordinal))throw new InvalidOperationException("Unsafe cleanup");
            await CleanupDirectory(target);
        }
    }
}
