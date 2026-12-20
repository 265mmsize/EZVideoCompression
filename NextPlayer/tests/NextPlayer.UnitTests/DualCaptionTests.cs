using NextPlayer.Domain.Models;
using Xunit;
namespace NextPlayer.UnitTests;

public sealed class DualCaptionTests
{
    private static DualCaptionFrame Frame => new("원문", "Translated", 50, 85, 50, 95, 28, true);
    [Fact]
    public void ValidatesBothLanesAndRejectsNonFiniteAndOversizePayloads()
    {
        Assert.Equal(Frame, DualCaptionFrame.Validate(Frame));
        Assert.Throws<ArgumentException>(() => DualCaptionFrame.Validate(Frame with { Primary = new string('x',4001) }));
        Assert.Throws<ArgumentException>(() => DualCaptionFrame.Validate(Frame with { Secondary = new string('x',4001) }));
        Assert.Throws<ArgumentOutOfRangeException>(() => DualCaptionFrame.Validate(Frame with { PrimaryX = double.NaN }));
        Assert.Throws<ArgumentOutOfRangeException>(() => DualCaptionFrame.Validate(Frame with { SecondaryY = 101 }));
        Assert.Throws<ArgumentOutOfRangeException>(() => DualCaptionFrame.Validate(Frame with { FontSize = 61 }));
        Assert.Throws<ArgumentOutOfRangeException>(() => DualCaptionFrame.Validate(Frame with { FontSize = double.PositiveInfinity }));
    }
    [Theory]
    [InlineData(0,0)] [InlineData(100,100)] [InlineData(50,50)]
    public void KeepsCaptionBoxesInsideViewportAndRecalculatesAfterResize(double x,double y)
    {
        foreach(var (width,height) in new[]{(1920d,1080d),(640d,320d),(8d,6d),(0d,0d)})
        {
            var box=CaptionPlacement.Place(width,height,900,200,x,y);
            Assert.InRange(box.Left,0,width); Assert.InRange(box.Top,0,height);
            Assert.InRange(box.Left+box.Width,0,width); Assert.InRange(box.Top+box.Height,0,height);
        }
    }
}
