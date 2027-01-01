import { Resampler } from './resample.ts';

export interface Capture { stop: () => Promise<void> }

export async function getStream(kind: 'micro' | 'pestana'): Promise<MediaStream> {
  try {
    if (kind === 'micro')
      // Sin cancelación de eco ni de ruido: pensadas para llamadas, se comen la voz de un profesor lejano.
      return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: 'include',
    } as DisplayMediaStreamOptions);
    if (!s.getAudioTracks().length) {
      s.getTracks().forEach((t) => t.stop());
      throw new Error('La pestaña se ha compartido sin sonido. Vuelve a intentarlo y activa la casilla de compartir el audio de la pestaña.');
    }
    return s;
  } catch (e) {
    const name = (e as DOMException).name;
    if (name === 'NotAllowedError')
      throw new Error(kind === 'micro' ? 'El navegador no tiene permiso para usar el micrófono. Actívalo en el icono junto a la dirección de la web.' : 'No se ha compartido ninguna pestaña.');
    if (name === 'NotFoundError') throw new Error('No se encuentra ningún micrófono. Conecta uno y vuelve a intentarlo.');
    if (name === 'NotReadableError') throw new Error('Otra aplicación está usando el micrófono. Ciérrala y vuelve a intentarlo.');
    throw e;
  }
}

/** Entrega el sonido de un MediaStream ya convertido a mono y 16 kHz. */
export async function startCapture(stream: MediaStream, onPcm: (pcm: Float32Array) => void, onEnded: () => void): Promise<Capture> {
  const ctx = new AudioContext();
  await ctx.audioWorklet.addModule('/engine/capture-worklet.js');
  if (ctx.state === 'suspended') await ctx.resume();
  const rs = new Resampler(ctx.sampleRate);
  const src = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
  const node = new AudioWorkletNode(ctx, 'capture', { numberOfOutputs: 1 });
  const mute = ctx.createGain();
  mute.gain.value = 0;
  src.connect(node).connect(mute).connect(ctx.destination);
  let last: (() => void) | null = null;
  node.port.onmessage = (ev: MessageEvent<{ pcm: Float32Array; last?: boolean }>) => {
    onPcm(rs.push(ev.data.pcm));
    if (ev.data.last) { onPcm(rs.flush()); last?.(); }
  };
  stream.getAudioTracks()[0].addEventListener('ended', onEnded);
  return {
    async stop() {
      await new Promise<void>((resolve) => {
        last = resolve;
        node.port.postMessage('stop');
        setTimeout(resolve, 1000);
      });
      stream.getTracks().forEach((t) => t.stop());
      await ctx.close();
    },
  };
}
