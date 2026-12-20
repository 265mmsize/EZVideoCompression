namespace NextPlayer.Domain.Models;

public sealed record DualCaptionFrame(string Primary, string Secondary, double PrimaryX, double PrimaryY,
    double SecondaryX, double SecondaryY, double FontSize, bool Enabled)
{
    public static DualCaptionFrame Validate(DualCaptionFrame frame)
    {
        if (frame.Primary is null || frame.Secondary is null || frame.Primary.Length > 4000 || frame.Secondary.Length > 4000)
            throw new ArgumentException("각 자막은 4,000자 이하여야 합니다.");
        foreach (var value in new[] { frame.PrimaryX, frame.PrimaryY, frame.SecondaryX, frame.SecondaryY })
            if (!double.IsFinite(value) || value is < 0 or > 100) throw new ArgumentOutOfRangeException(nameof(frame), "자막 위치는 0~100 범위입니다.");
        if (!double.IsFinite(frame.FontSize) || frame.FontSize is < 12 or > 60)
            throw new ArgumentOutOfRangeException(nameof(frame), "자막 글자 크기는 12~60 범위입니다.");
        return frame;
    }
}

public sealed record CaptionPlacement(double Left, double Top, double Width, double Height)
{
    public static CaptionPlacement Place(double viewportWidth, double viewportHeight, double width, double height, double x, double y)
    {
        if (new[] {viewportWidth, viewportHeight, width, height, x, y}.Any(value => !double.IsFinite(value)))
            throw new ArgumentOutOfRangeException(nameof(viewportWidth));
        viewportWidth = Math.Max(0, viewportWidth); viewportHeight = Math.Max(0, viewportHeight);
        var insetX = Math.Min(8, viewportWidth / 2); var insetY = Math.Min(8, viewportHeight / 2);
        width = Math.Clamp(width, 0, Math.Max(0, viewportWidth - 2 * insetX));
        height = Math.Clamp(height, 0, Math.Max(0, viewportHeight - 2 * insetY));
        return new(insetX + Math.Max(0, viewportWidth - 2 * insetX - width) * Math.Clamp(x, 0, 100) / 100,
            insetY + Math.Max(0, viewportHeight - 2 * insetY - height) * Math.Clamp(y, 0, 100) / 100, width, height);
    }
}
