namespace NextPlayer.Domain.Models;

public enum PlaybackState { Empty, Opening, Playing, Paused, Stopped, Ended, Error }
public enum RepeatMode { None, One, All }
public sealed record MediaEntry(Guid Id, string Path)
{
    public string Name => System.IO.Path.GetFileName(Path);
}
public sealed record PlaybackSnapshot(PlaybackState State, long TimeMs, long DurationMs,
    bool CanSeek, string? Error = null, int AudioTrackCount = 0, int VideoTrackCount = 0,
    int DecodedAudio = 0, int DisplayedPictures = 0, string? SourcePath = null, int PlayedAudioBuffers = 0,
    double RequestedRate = 1, LoopRange? Loop = null);

public sealed record PlayerSettings
{
    public AudioDspSettings Dsp { get; init; } = new();
    public int Version { get; init; } = 1;
    public int Volume { get; init; } = 80;
    public bool Muted { get; init; }
    public bool DarkTheme { get; init; } = true;
    public bool AutoNext { get; init; } = true;
    public bool ResumePosition { get; init; } = true;
    public RepeatMode Repeat { get; init; }
    public double WindowWidth { get; init; } = 1180;
    public double WindowHeight { get; init; } = 760;
    public double[] RatePresets { get; init; } = [0.5, 1, 1.5, 2];
    public int SeekStepSeconds { get; init; } = 5;
    public bool AlwaysOnTop { get; init; }
    public bool PlaylistVisible { get; init; } = true;
    public static PlayerSettings Validate(PlayerSettings value)
    {
        AudioDspSettings.Validate(value.Dsp ?? throw new InvalidDataException("Missing DSP settings"));
        if (value.Version != 1) throw new InvalidDataException("지원하지 않는 설정 버전입니다.");
        if (value.RatePresets is null || value.RatePresets.Length is < 1 or > 12 || value.RatePresets.Distinct().Count() != value.RatePresets.Length)
            throw new InvalidDataException("배속 프리셋은 중복 없이 1~12개여야 합니다.");
        try { foreach (var rate in value.RatePresets) PlaybackValues.Rate(rate); }
        catch (ArgumentException e) { throw new InvalidDataException("배속 프리셋 값이 올바르지 않습니다.",e); }
        if (value.SeekStepSeconds is < 1 or > 600 || value.Volume is < 0 or > 100 || !Enum.IsDefined(value.Repeat) ||
            !double.IsFinite(value.WindowWidth) || value.WindowWidth is < 640 or > 7680 ||
            !double.IsFinite(value.WindowHeight) || value.WindowHeight is < 480 or > 4320)
            throw new InvalidDataException("설정 값이 허용 범위를 벗어났습니다.");
        return value;
    }
}
