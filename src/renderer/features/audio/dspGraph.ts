import type { DspSettings } from './dspSettings';

/** Native Web Audio nodes; all wet stages are stereo headphone processing, not an Atmos decoder. */
export function createDspGraph(context: BaseAudioContext) {
  const input = context.createGain(),
    output = context.createGain();
  const dry = context.createGain(),
    wet = context.createGain();
  dry.gain.value = 1;
  wet.gain.value = 0;
  const bass = context.createBiquadFilter();
  bass.type = 'lowshelf';
  bass.frequency.value = 180;
  const voice = context.createBiquadFilter();
  voice.type = 'peaking';
  voice.frequency.value = 2200;
  voice.Q.value = 0.8;
  const normalize = context.createDynamicsCompressor();
  normalize.attack.value = 0.02;
  normalize.release.value = 0.3;
  const makeup = context.createGain(),
    spatialDry = context.createGain(),
    spatialWet = context.createGain();
  const split = context.createChannelSplitter(2),
    left = context.createPanner(),
    right = context.createPanner(),
    spatialSum = context.createGain();
  for (const [node, x] of [
    [left, -1],
    [right, 1],
  ] as const) {
    node.panningModel = 'HRTF';
    node.distanceModel = 'inverse';
    node.rolloffFactor = 0;
    node.positionX.value = x;
    node.positionY.value = 0;
    node.positionZ.value = -1;
  }
  const stereo = context.createGain();
  stereo.channelCount = 2;
  stereo.channelCountMode = 'explicit';
  stereo.channelInterpretation = 'speakers';
  const room = context.createConvolver(),
    roomWet = context.createGain(),
    roomTone = context.createBiquadFilter();
  roomTone.type = 'lowpass';
  roomTone.frequency.value = 6500;
  const impulse = context.createBuffer(2, Math.ceil(context.sampleRate * 0.12), context.sampleRate);
  let seed = 72341;
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = ((seed / 4294967296) * 2 - 1) * Math.pow(1 - i / data.length, 3) * 0.08;
    }
    for (const [time, gain] of [
      [0.011, 0.4],
      [0.019, 0.23],
      [0.031, 0.13],
    ] as const) {
      const index = Math.floor((time + channel * 0.001) * context.sampleRate);
      if (index < data.length) data[index] = (data[index] ?? 0) + gain;
    }
  }
  room.normalize = false;
  room.buffer = impulse;
  const protection = context.createDynamicsCompressor();
  protection.knee.value = 0;
  protection.attack.value = 0.001;
  protection.release.value = 0.08;
  const clip = context.createWaveShaper();
  clip.oversample = 'none';
  input.connect(dry).connect(output);
  input.connect(bass).connect(voice).connect(normalize).connect(makeup);
  makeup.connect(spatialDry).connect(spatialSum);
  makeup.connect(stereo).connect(split);
  split.connect(left, 0);
  split.connect(right, 1);
  left.connect(spatialWet);
  right.connect(spatialWet);
  spatialWet.connect(spatialSum);
  spatialWet.connect(roomTone).connect(room).connect(roomWet).connect(spatialSum);
  spatialSum.connect(protection).connect(clip).connect(wet).connect(output);
  let lastCeiling: number | undefined;
  const smooth = (parameter: AudioParam, target: number): void => {
    parameter.cancelScheduledValues(context.currentTime);
    parameter.setTargetAtTime(target, context.currentTime, 0.015);
  };
  return {
    input,
    output,
    apply(settings: DspSettings): void {
      smooth(dry.gain, settings.enabled ? 0 : 1);
      smooth(wet.gain, settings.enabled ? 1 : 0);
      const emphasis = settings.voice ? settings.voiceAmount / 100 : 0;
      smooth(bass.gain, -3 * emphasis);
      smooth(voice.gain, 6 * emphasis);
      smooth(normalize.threshold, settings.normalize ? -24 : 0);
      smooth(normalize.ratio, settings.normalize ? 3.5 : 1);
      smooth(normalize.knee, settings.normalize ? 12 : 0);
      smooth(makeup.gain, settings.normalize ? 1.6 : 1);
      const space = settings.spatial ? settings.spatialAmount / 100 : 0;
      smooth(spatialDry.gain, 1 - space * 0.7);
      smooth(spatialWet.gain, space * 0.7);
      smooth(roomWet.gain, space * 0.14);
      smooth(protection.threshold, settings.limiter ? settings.ceilingDb - 3 : 0);
      smooth(protection.ratio, settings.limiter ? 20 : 1);
      const ceiling = settings.limiter ? Math.pow(10, settings.ceilingDb / 20) : undefined;
      if (ceiling !== lastCeiling) {
        if (ceiling === undefined) clip.curve = null;
        else {
          const curve = new Float32Array(65537);
          for (let i = 0; i < curve.length; i++)
            curve[i] = Math.max(-ceiling, Math.min(ceiling, (i / (curve.length - 1)) * 2 - 1));
          clip.curve = curve;
        }
        lastCeiling = ceiling;
      }
    },
  };
}
