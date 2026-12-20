using NextPlayer.Infrastructure.Playback;
using Xunit;
namespace NextPlayer.UnitTests;

public sealed class PcmPacketQueueTests
{
    [Fact] public async Task FastDecoderWaitsWithoutOverflowOrDroppingAndResumesWhenOutputConsumes()
    {
        var queue = new PcmPacketQueue(8);
        Assert.True(queue.Enqueue(new short[8], 100));
        var producer = Task.Run(() => queue.Enqueue(new short[4], 200));
        await Task.Delay(80); Assert.False(producer.IsCompleted); Assert.Equal(8, queue.Samples);
        Assert.True(queue.TryDequeue(out var first)); Assert.Equal(100, first.Pts);
        Assert.True(await producer.WaitAsync(TimeSpan.FromSeconds(2))); Assert.Equal(4, queue.Samples);
        Assert.True(queue.TryDequeue(out var next)); Assert.Equal(200, next.Pts);
    }
    [Fact] public void FlushRejectsRemainingChunksOfTheOldPacketEvenAfterResume()
    {
        var queue = new PcmPacketQueue(8); var epoch = queue.Generation;
        queue.Enqueue(new short[2], 100, epoch); queue.Suspend(); queue.Clear(); queue.Resume();
        Assert.False(queue.Enqueue(new short[2], 200, epoch)); Assert.Equal(0, queue.Samples);
        Assert.True(queue.Enqueue(new short[2], 300));
    }
    [Theory] [InlineData("suspend")] [InlineData("flush")] [InlineData("close")]
    public async Task NativeControlsWakeBlockedProducerAndRejectPreviousGeneration(string control)
    {
        var queue = new PcmPacketQueue(8); queue.Enqueue(new short[8], 100);
        var producer = Task.Run(() => queue.Enqueue(new short[4], 200));
        await Task.Delay(80); Assert.False(producer.IsCompleted);
        if (control == "suspend") queue.Suspend(); else if (control == "flush") queue.Clear(); else queue.Complete();
        Assert.False(await producer.WaitAsync(TimeSpan.FromSeconds(2)));
        if (control != "close") { queue.Clear(); queue.Resume(); Assert.True(queue.Enqueue(new short[2], 300)); }
        Assert.InRange(queue.Samples, 0, 8);
    }
}
