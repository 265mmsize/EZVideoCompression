namespace NextPlayer.Application.Services;

public static class MediaTime
{
    // Hours must not wrap at 24h; no FPS assumptions or "frame-accurate" claims.
    public static string FormatSeconds(double seconds)
    {
        long total = double.IsFinite(seconds) ? (long)Math.Clamp(Math.Floor(seconds), 0, long.MaxValue / 1000) : 0;
        return $"{total / 3600:00}:{total / 60 % 60:00}:{total % 60:00}";
    }
}
