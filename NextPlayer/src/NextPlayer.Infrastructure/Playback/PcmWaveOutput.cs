using System.Runtime.InteropServices;
using NextPlayer.Domain.Models;
namespace NextPlayer.Infrastructure.Playback;

/// <summary>Windows shared 48 kHz S16 stereo output; no native calls back into VLC from callbacks.
/// Owned buffers stay pinned until WHDR_DONE. At most two seconds pending and 80 ms submitted.</summary>
public sealed class PcmWaveOutput : IDisposable
{
    private const int Rate = 48000, Channels = 2;
    private readonly object sync = new();
    private readonly PcmPacketQueue queue = new(Rate * Channels * 2);
    private readonly List<Block> submitted = new();
    private readonly StereoDsp dsp = new();
    private readonly Thread worker;
    private IntPtr device;
    private long pausedAt;
    private bool paused, stopping;
    private double volume = 0.8;
    private string? failure;
    private int played;
    public string? Error => Volatile.Read(ref failure);
    public int PlayedBuffers => Volatile.Read(ref played);
    public double Peak { get; private set; }
    public PcmWaveOutput()
    {
        var format = new WaveFormat { Tag = 1, Channels = Channels, SamplesPerSec = Rate, AvgBytesPerSec = Rate * Channels * 2, BlockAlign = Channels * 2, Bits = 16 };
        Check(waveOutOpen(out device, uint.MaxValue, ref format, IntPtr.Zero, IntPtr.Zero, 0));
        worker = new Thread(Run) { IsBackground = true, Name = "Hongs PCM output" }; worker.Start();
    }
    public void Configure(AudioDspSettings value) => dsp.Configure(value);
    public void SetVolume(int value, bool mute) { lock (sync) volume = mute ? 0 : Math.Clamp(value, 0, 100) / 100.0; }
    public void Suspend() => queue.Suspend();
    public void Resume() => queue.Resume();
    public void Enqueue(IntPtr data, uint frames, long pts)
    {
        try
        {
            var epoch = queue.Generation;
            var sampleCount = (long)frames * Channels;
            if (Error is not null) return;
            for (long offset = 0; offset < sampleCount; offset += 1920)
            {
                if (!queue.Accepting || queue.Generation != epoch) return;
                var part = new short[(int)Math.Min(1920, sampleCount - offset)];
                Marshal.Copy(IntPtr.Add(data, checked((int)(offset * sizeof(short)))), part, 0, part.Length);
                if (!queue.Enqueue(part, pts + offset * 1000000 / (Rate * Channels), epoch)) return;
            }
        }
        catch (Exception e) { Volatile.Write(ref failure, e.Message); queue.Suspend(); }
    }
    public void Pause(bool value, long date)
    {
        lock (sync)
        {
            if (stopping) return;
            if (value) pausedAt = date;
            else if (pausedAt > 0 && date > pausedAt) { queue.Shift(date - pausedAt); pausedAt = 0; }
            paused = value;
            var result = value ? waveOutPause(device) : waveOutRestart(device);
            if (result != 0) Volatile.Write(ref failure, "오디오 장치를 일시정지·재개하지 못했습니다.");
        }
    }
    public void Flush()
    {
        lock (sync)
        {
            if (stopping) return;
            queue.Clear(); dsp.Reset();
            if (waveOutReset(device) != 0) { Volatile.Write(ref failure, "오디오 버퍼를 비우지 못했습니다."); return; }
            Collect(false); paused = false;
        }
    }
    private void Collect(bool completed = true)
    {
        for (var i = submitted.Count - 1; i >= 0; i--)
        {
            var block = submitted[i];
            if ((Marshal.PtrToStructure<WaveHeader>(block.Header).Flags & 1) == 0) continue;
            if (waveOutUnprepareHeader(device, block.Header, (uint)Marshal.SizeOf<WaveHeader>()) != 0) continue;
            submitted.RemoveAt(i); block.Dispose(); if (completed) Interlocked.Increment(ref played);
        }
    }
    private void Run()
    {
        try
        {
            while (true)
            {
                lock (sync)
                {
                    if (stopping) return;
                    Collect();
                    if (!paused && failure is null && queue.TryPeek(out var next))
                    {
                        var buffered = submitted.Sum(x => x.Samples.Length);
                        // libvlc provides absolute presentation timestamps in microseconds.
                        var remainingUs = next.Pts - libvlc_clock();
                        if (buffered < Rate * Channels * 0.08 && remainingUs <= (long)buffered * 1000000 / (Rate * Channels) + 5000)
                        {
                            if (!queue.TryDequeue(out next)) continue;
                            dsp.Process(next.Samples, volume);
                            Peak = next.Samples.Length == 0 ? 0 : next.Samples.Max(x => Math.Abs((int)x)) / 32768.0;
                            var block = new Block(next.Samples);
                            try
                            {
                                Check(waveOutPrepareHeader(device, block.Header, (uint)Marshal.SizeOf<WaveHeader>()));
                                submitted.Add(block);
                                Check(waveOutWrite(device, block.Header, (uint)Marshal.SizeOf<WaveHeader>()));
                            }
                            catch
                            {
                                if (!submitted.Contains(block)) block.Dispose();
                                else if (waveOutUnprepareHeader(device, block.Header, (uint)Marshal.SizeOf<WaveHeader>()) == 0)
                                { submitted.Remove(block); block.Dispose(); }
                                throw;
                            }
                        }
                    }
                }
                Thread.Sleep(4);
            }
        }
        catch (Exception e) { Volatile.Write(ref failure, "오디오 출력 오류: " + e.Message); queue.Suspend(); }
    }
    public void Drain()
    {
        // Called by VLC's audio thread; never acquire the playback gate or call VLC here.
        var deadline = Environment.TickCount64 + 3000;
        while (Environment.TickCount64 < deadline)
        {
            lock (sync) { if (stopping || paused || failure is not null || (!queue.Accepting || (queue.Count == 0 && submitted.Count == 0))) return; }
            Thread.Sleep(5);
        }
    }
    public void Dispose()
    {
        lock (sync) { if (stopping) return; stopping = true; queue.Complete(); }
        worker.Join();
        lock (sync)
        {
            waveOutReset(device); Collect(false);
            // Never release memory still owned by the driver if reset/unprepare failed.
            if (submitted.Count == 0) { waveOutClose(device); device = IntPtr.Zero; }
        }
    }
    private static void Check(uint code) { if (code != 0) throw new InvalidOperationException($"Windows 오디오 장치를 사용할 수 없습니다 ({code})."); }
    private sealed class Block : IDisposable
    {
        public short[] Samples { get; }
        private GCHandle pin;
        public IntPtr Header { get; }
        public Block(short[] samples)
        {
            Samples = samples; pin = GCHandle.Alloc(samples, GCHandleType.Pinned);
            Header = Marshal.AllocHGlobal(Marshal.SizeOf<WaveHeader>());
            Marshal.StructureToPtr(new WaveHeader { Data = pin.AddrOfPinnedObject(), Length = (uint)samples.Length * 2 }, Header, false);
        }
        public void Dispose() { Marshal.FreeHGlobal(Header); pin.Free(); }
    }
    [StructLayout(LayoutKind.Sequential, Pack = 2)] private struct WaveFormat
    { public ushort Tag, Channels; public uint SamplesPerSec, AvgBytesPerSec; public ushort BlockAlign, Bits, Extra; }
    [StructLayout(LayoutKind.Sequential)] private struct WaveHeader
    { public IntPtr Data; public uint Length, Recorded; public IntPtr User; public uint Flags, Loops; public IntPtr Next, Reserved; }
    [DllImport("libvlc", CallingConvention = CallingConvention.Cdecl)] private static extern long libvlc_clock();
    [DllImport("winmm.dll")] private static extern uint waveOutOpen(out IntPtr handle, uint device, ref WaveFormat format, IntPtr callback, IntPtr instance, uint flags);
    [DllImport("winmm.dll")] private static extern uint waveOutPrepareHeader(IntPtr handle, IntPtr header, uint size);
    [DllImport("winmm.dll")] private static extern uint waveOutUnprepareHeader(IntPtr handle, IntPtr header, uint size);
    [DllImport("winmm.dll")] private static extern uint waveOutWrite(IntPtr handle, IntPtr header, uint size);
    [DllImport("winmm.dll")] private static extern uint waveOutPause(IntPtr handle);
    [DllImport("winmm.dll")] private static extern uint waveOutRestart(IntPtr handle);
    [DllImport("winmm.dll")] private static extern uint waveOutReset(IntPtr handle);
    [DllImport("winmm.dll")] private static extern uint waveOutClose(IntPtr handle);
}
