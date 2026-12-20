using NextPlayer.Domain.Models;
namespace NextPlayer.Infrastructure.Playback;

/// <summary>Own stereo PCM DSP. Crossfeed/delay is not HRTF/Atmos decoding. One processing thread.</summary>
public sealed class StereoDsp
{
    private AudioDspSettings settings = new();
    private readonly double[] low = new double[2], presence = new double[2];
    private readonly double[,] delay = new double[2, 17];
    private int cursor;
    private double envelope, mix;
    public void Configure(AudioDspSettings value) => Volatile.Write(ref settings, AudioDspSettings.Validate(value));
    public void Reset() { Array.Clear(low); Array.Clear(presence); Array.Clear(delay); cursor = 0; envelope = 0; }
    public void Process(Span<short> samples, double volume = 1)
    {
        if (samples.Length % 2 != 0) throw new ArgumentException("Stereo samples required");
        var value = Volatile.Read(ref settings);
        var ceiling = Math.Pow(10, value.CeilingDb / 20);
        for (var i = 0; i < samples.Length; i += 2)
        {
            var left = samples[i] / 32768.0; var right = samples[i + 1] / 32768.0;
            mix += ((value.Enabled ? 1 : 0) - mix) / 720; // 15 ms enable/bypass transition
            double Filter(double x, int channel)
            {
                low[channel] += 0.0233 * (x - low[channel]);
                presence[channel] += 0.27 * (x - presence[channel]);
                return value.Voice ? x + value.VoiceAmount / 100 * (0.8 * (presence[channel] - low[channel]) - 0.12 * low[channel]) : x;
            }
            var l = Filter(left, 0); var r = Filter(right, 1);
            var peak = Math.Max(Math.Abs(l), Math.Abs(r));
            envelope += (peak > envelope ? 0.003 : 0.00007) * (peak - envelope);
            if (value.Normalize)
            {
                const double threshold = 0.063095734;
                var gain = envelope > threshold ? Math.Pow(envelope / threshold, 1.0 / 3.5 - 1) * 1.6 : 1.6;
                l *= gain; r *= gain;
            }
            var amount = value.Spatial ? value.SpatialAmount / 100 * 0.3 : 0;
            var dl = delay[0, cursor]; var dr = delay[1, cursor];
            delay[0, cursor] = l; delay[1, cursor] = r; cursor = (cursor + 1) % 17;
            var wetL = l * (1 - amount) + dr * amount;
            var wetR = r * (1 - amount) + dl * amount;
            if (value.Limiter) { wetL = Math.Clamp(wetL, -ceiling, ceiling); wetR = Math.Clamp(wetR, -ceiling, ceiling); }
            var finalL = left + (wetL - left) * mix; var finalR = right + (wetR - right) * mix;
            if (value.Enabled && value.Limiter) { finalL = Math.Clamp(finalL, -ceiling, ceiling); finalR = Math.Clamp(finalR, -ceiling, ceiling); }
            samples[i] = Quantize(finalL * volume);
            samples[i + 1] = Quantize(finalR * volume);
        }
    }
    private static short Quantize(double value) => (short)Math.Clamp(Math.Round(value * 32768), short.MinValue, short.MaxValue);
}
