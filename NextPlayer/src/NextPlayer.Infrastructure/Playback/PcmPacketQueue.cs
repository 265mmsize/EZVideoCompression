namespace NextPlayer.Infrastructure.Playback;

/// <summary>Sample-bounded backpressure, with explicit interruption before native playback controls.</summary>
public sealed class PcmPacketQueue(int capacitySamples)
{
    private readonly object sync = new();
    private readonly Queue<(short[] Samples, long Pts)> packets = new();
    private int samples, generation;
    private bool accepting = true, closed;
    public int Generation { get { lock (sync) return generation; } }
    public int Count { get { lock (sync) return packets.Count; } }
    public int Samples { get { lock (sync) return samples; } }
    public bool Accepting { get { lock (sync) return accepting && !closed; } }
    public bool Enqueue(short[] data, long pts, int? expectedGeneration = null)
    {
        if (data.Length > capacitySamples) throw new ArgumentOutOfRangeException(nameof(data));
        lock (sync)
        {
            var epoch = expectedGeneration ?? generation;
            while (!closed && accepting && epoch == generation && samples + data.Length > capacitySamples)
                Monitor.Wait(sync);
            if (closed || !accepting || epoch != generation) return false;
            packets.Enqueue((data, pts)); samples += data.Length; return true;
        }
    }
    public bool TryPeek(out (short[] Samples, long Pts) packet) { lock (sync) return packets.TryPeek(out packet); }
    public bool TryDequeue(out (short[] Samples, long Pts) packet)
    {
        lock (sync)
        {
            if (!packets.TryDequeue(out packet)) return false;
            samples -= packet.Samples.Length; Monitor.PulseAll(sync); return true;
        }
    }
    public void Suspend() { lock (sync) { accepting = false; generation++; Monitor.PulseAll(sync); } }
    public void Resume() { lock (sync) { if (!closed) accepting = true; Monitor.PulseAll(sync); } }
    public void Clear() { lock (sync) { packets.Clear(); samples = 0; generation++; Monitor.PulseAll(sync); } }
    public void Complete() { lock (sync) { closed = true; accepting = false; packets.Clear(); samples = 0; generation++; Monitor.PulseAll(sync); } }
    public void Shift(long microseconds)
    {
        lock (sync)
        {
            var values = packets.ToArray(); packets.Clear();
            foreach (var packet in values) packets.Enqueue((packet.Samples, packet.Pts + microseconds));
        }
    }
}
