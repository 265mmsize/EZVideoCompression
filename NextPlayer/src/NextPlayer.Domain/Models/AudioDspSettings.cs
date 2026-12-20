namespace NextPlayer.Domain.Models;

public sealed record AudioDspSettings
{
    public bool Enabled { get; init; }
    public bool Voice { get; init; }
    public bool Normalize { get; init; } = true;
    public bool Limiter { get; init; } = true;
    public bool Spatial { get; init; } = true;
    public double VoiceAmount { get; init; } = 50;
    public double SpatialAmount { get; init; } = 35;
    public double CeilingDb { get; init; } = -1;
    public static AudioDspSettings Validate(AudioDspSettings value)
    {
        if (!double.IsFinite(value.VoiceAmount) || value.VoiceAmount is < 0 or > 100 ||
            !double.IsFinite(value.SpatialAmount) || value.SpatialAmount is < 0 or > 100 ||
            !double.IsFinite(value.CeilingDb) || value.CeilingDb is < -12 or > -0.3)
            throw new InvalidDataException("음향 효과 설정 범위를 확인하세요.");
        return value;
    }
}
