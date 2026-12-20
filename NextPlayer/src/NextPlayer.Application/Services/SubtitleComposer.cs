using System.Globalization;
using System.Text;
using NextPlayer.Domain.Models;
namespace NextPlayer.Application.Services;

public static class SubtitleComposer
{
    public static string Srt(IReadOnlyList<SubtitleCue> cues,long delayMs)
    {
        if (delayMs is < -3600000 or > 3600000) throw new ArgumentOutOfRangeException(nameof(delayMs));
        var text = new StringBuilder(); int number=0;
        foreach(var cue in cues)
        {
            long start=checked(cue.StartMs+delayMs), end=checked(cue.EndMs+delayMs);
            if(end<=0) continue; start=Math.Max(0,start);
            text.Append(++number).Append('\n').Append(PlaybackValues.Time(start).Replace('.',',')).Append(" --> ").Append(PlaybackValues.Time(end).Replace('.',',')).Append('\n')
                .Append(cue.Text.Replace("\r","").Replace("\n\n","\n")).Append("\n\n");
        }
        return text.ToString();
    }
    public static string Ass(IReadOnlyList<SubtitleCue> cues,SubtitleTextStyle style)
    {
        style=SubtitleTextStyle.Validate(style);
        string bgr=style.Color[4..6]+style.Color[2..4]+style.Color[0..2];
        var text=new StringBuilder("[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n");
        text.Append(CultureInfo.InvariantCulture,$"Style: Default,{style.FontName},{style.FontSize},&H00{bgr},&H00{bgr},&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,{style.Outline},1,{style.Alignment},32,32,{style.Margin},1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n");
        foreach(var cue in cues)
        {
            if(cue.StartMs<0||cue.EndMs<=cue.StartMs)throw new InvalidDataException("자막 시간 구간이 올바르지 않습니다.");
            // Text mode: fullwidth braces prevent source text from becoming ASS override blocks.
            var content=cue.Text.Replace("\r","").Replace("{","｛").Replace("}","｝").Replace("\\","＼").Replace("\n","\\N");
            text.Append("Dialogue: 0,").Append(AssTime(cue.StartMs,false)).Append(',').Append(AssTime(cue.EndMs,true)).Append(",Default,,0,0,0,,").Append(content).Append('\n');
        }
        return text.ToString();
    }
    private static string AssTime(long ms,bool roundUp)
    {
        long cs=roundUp?checked(ms+9)/10:ms/10;
        return FormattableString.Invariant($"{cs/360000}:{cs/6000%60:00}:{cs/100%60:00}.{cs%100:00}");
    }
    public static LoopRange CueRange(SubtitleCue cue,long delayMs,long leadMs,long tailMs,long durationMs)
    {
        if(leadMs is < 0 or > 5000||tailMs is < 0 or > 5000)throw new ArgumentOutOfRangeException(nameof(leadMs));
        long start=Math.Max(0,checked(cue.StartMs+delayMs-leadMs)); long end=checked(cue.EndMs+delayMs+tailMs);
        if(durationMs>0) end=Math.Min(durationMs,end);
        return LoopRange.Validate(start,end,durationMs);
    }
}
