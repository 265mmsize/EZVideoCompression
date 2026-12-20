namespace NextPlayer.Domain.Models;

public sealed record SubtitleTextStyle
{
    public string FontName { get; init; } = "Malgun Gothic";
    public int FontSize { get; init; } = 48;
    public string Color { get; init; } = "FFFFFF";
    public int Outline { get; init; } = 2;
    public int Alignment { get; init; } = 2;
    public int Margin { get; init; } = 32;
    public static SubtitleTextStyle Validate(SubtitleTextStyle value)
    {
        if (string.IsNullOrWhiteSpace(value.FontName) || value.FontName.Length > 100 || value.FontName.IndexOfAny([',','\r','\n']) >= 0 ||
            value.FontSize is < 12 or > 120 || value.Outline is < 0 or > 6 || value.Alignment is < 1 or > 9 || value.Margin is < 0 or > 200 ||
            value.Color is null || value.Color.Length != 6 || !value.Color.All(Uri.IsHexDigit))
            throw new InvalidDataException("자막 스타일 범위를 확인하세요 (글자 12~120, 테두리 0~6, 여백 0~200, RGB 6자리).");
        return value with { Color = value.Color.ToUpperInvariant(), FontName = value.FontName.Trim() };
    }
}
public sealed record SubtitleProfile(long DelayMs, SubtitleTextStyle Style)
{
    public static SubtitleProfile Validate(SubtitleProfile value)
    {
        if (value.DelayMs is < -3600000 or > 3600000 || value.Style is null) throw new InvalidDataException("자막 싱크는 ±1시간 이내여야 합니다.");
        return value with { Style = SubtitleTextStyle.Validate(value.Style) };
    }
}
public sealed record EmbeddedSubtitle(int Index,string Codec,string Language,string Title,bool IsText)
{
    public string Display => $"#{Index} · {Language} · {Title} · {Codec}{(IsText ? "" : " (이미지 자막)")}";
}
