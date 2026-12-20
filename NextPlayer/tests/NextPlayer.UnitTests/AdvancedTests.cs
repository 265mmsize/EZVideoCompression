using NextPlayer.Application.Services;
using NextPlayer.Domain.Models;
using Xunit;
namespace NextPlayer.UnitTests;
public sealed class AdvancedTests
{
    [Theory][InlineData(0)][InlineData(601)]
    public void SeekIntervalRejectsOutOfRange(int step) => Assert.Throws<InvalidDataException>(() => PlayerSettings.Validate(new(){SeekStepSeconds=step}));
    [Theory]
    [InlineData(0.1)][InlineData(1.0)][InlineData(4.0)]
    public void ValidRate(double value) => Assert.Equal(value, PlaybackValues.Rate(value));
    [Theory]
    [InlineData(0)][InlineData(4.1)][InlineData(1.25)][InlineData(double.NaN)]
    public void InvalidRate(double value) => Assert.Throws<ArgumentException>(() => PlaybackValues.Rate(value));
    [Fact]
    public void TimeAndLoopBoundaries()
    {
        Assert.Equal(90000125,PlaybackValues.ParseTime("25:00:00.125"));
        Assert.Equal("25:00:00.125",PlaybackValues.Time(90000125));
        Assert.Equal(1234,PlaybackValues.ParseTime("1.234"));
        Assert.Throws<FormatException>(() => PlaybackValues.ParseTime("60:60"));
        Assert.Throws<FormatException>(() => PlaybackValues.ParseTime("-1"));
        Assert.Throws<FormatException>(() => PlaybackValues.ParseTime("1.5:00"));
        Assert.Throws<ArgumentException>(() => LoopRange.Validate(0,249,1000));
        Assert.Throws<ArgumentException>(() => LoopRange.Validate(500,1001,1000));
        Assert.Throws<ArgumentException>(() => LoopRange.Validate(long.MaxValue,long.MinValue,0));
        Assert.Equal(new LoopRange(0,250),LoopRange.Validate(0,250,250));
    }
    [Theory]
    [InlineData("srt","1\n00:00:00,000 --> 00:00:02,000\n<b>안녕</b>\n\n2\n00:00:01,000 --> 00:00:03,000\n겹침")]
    [InlineData("vtt","WEBVTT\n\n00:00.000 --> 00:02.000 align:start\n안녕\n\n00:01.000 --> 00:03.000\n겹침")]
    [InlineData("ass","[Events]\nFormat: Layer, Start, End, Text\nDialogue: 0,0:00:00.00,0:00:02.00,{\\b1}안녕\nDialogue: 0,0:00:01.00,0:00:03.00,겹침")]
    [InlineData("ssa","[Events]\nFormat: Marked, Start, End, Text\nDialogue: 0,0:00:00.00,0:00:02.00,안녕\nDialogue: 0,0:00:01.00,0:00:03.00,겹침")]
    public void SubtitleFormatsPreserveZeroAndOverlaps(string format,string input)
    { var cues = SubtitleParser.Parse(input,format); Assert.Equal(2,cues.Count); Assert.Equal("안녕",cues[0].Text); Assert.Equal(0,cues[0].StartMs); Assert.True(cues[1].StartMs < cues[0].EndMs); }
    [Fact]
    public void SamiLanguageAndExplicitEnd()
    { var cues = SubtitleParser.Parse("<SYNC Start=0><P Class=KRCC>안녕<P Class=ENCC>Hello<SYNC Start=1000><P Class=KRCC>&nbsp;", "smi"); Assert.Single(cues); Assert.Equal("안녕",cues[0].Text); Assert.Equal(1000,cues[0].EndMs); }
    [Fact]
    public void MalformedSubtitleAndPresetFailExplicitly()
    { Assert.Throws<InvalidDataException>(() => SubtitleParser.Parse("1\ninvalid --> 00:00:01,000\ntext", "srt")); Assert.Throws<InvalidDataException>(() => PlayerSettings.Validate(new() { RatePresets = [1.25] })); }
}
