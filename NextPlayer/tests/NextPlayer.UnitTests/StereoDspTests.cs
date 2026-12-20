using NextPlayer.Domain.Models;
using NextPlayer.Infrastructure.Playback;
using Xunit;
namespace NextPlayer.UnitTests;

public sealed class StereoDspTests
{
    private static short[] Tone(double amplitude, int hz = 2200, bool leftOnly = false)
    {
        var samples = new short[48000 * 2];
        for (var i = 0; i < 48000; i++)
        {
            samples[i * 2] = (short)(Math.Sin(2 * Math.PI * hz * i / 48000) * amplitude * 32767);
            samples[i * 2 + 1] = leftOnly ? (short)0 : samples[i * 2];
        }
        return samples;
    }
    private static double Rms(short[] data) => Math.Sqrt(data.Skip(24000).Average(x => (double)x * x));
    [Fact] public void BypassIsExactAndVolumeMuteAreAfterTheEffects()
    {
        var dsp = new StereoDsp(); var input = Tone(.2); var output = input.ToArray(); dsp.Process(output);
        Assert.Equal(input, output);
        dsp.Configure(new() { Enabled = true, Voice = true }); dsp.Process(output, 0);
        Assert.All(output, value => Assert.Equal(0, value));
        Assert.Throws<InvalidDataException>(() => dsp.Configure(new() { CeilingDb = double.NaN }));
    }
    [Fact] public void VoiceAndNormalizationIncreaseQuietSignalsAndLimitLoudSignals()
    {
        var original = Tone(.02); var voice = original.ToArray(); var dsp = new StereoDsp();
        dsp.Configure(new() { Enabled = true, Voice = true, VoiceAmount = 100, Normalize = false, Spatial = false, Limiter = false });
        dsp.Process(voice); Assert.True(Rms(voice) > Rms(original) * 1.15);
        var quiet = original.ToArray(); dsp = new StereoDsp();
        dsp.Configure(new() { Enabled = true, Normalize = true, Spatial = false, Limiter = false });
        dsp.Process(quiet); Assert.True(Rms(quiet) > Rms(original) * 1.5);
        var loud = Tone(.95); dsp = new StereoDsp();
        dsp.Configure(new() { Enabled = true, Voice = true, CeilingDb = -12, Spatial = false });
        dsp.Process(loud); Assert.True(loud.Skip(24000).Max(x => Math.Abs((int)x)) / 32768.0 < .252);
    }
    [Fact] public void SpatialCreatesOppositeEarSignalAndResetClearsHistory()
    {
        var source = Tone(.2, 440, true); var dsp = new StereoDsp();
        dsp.Configure(new() { Enabled = true, Spatial = true, SpatialAmount = 100, Normalize = false });
        dsp.Process(source); Assert.Contains(source.Where((_, i) => i % 2 == 1), x => Math.Abs((int)x) > 100);
        dsp.Reset(); var silence = new short[400]; dsp.Process(silence); Assert.All(silence, x => Assert.Equal(0, x));
    }
}
