/** Records the microphone; stop() gives a 16 kHz mono WAV, which every speech model takes. */
export async function record() {
  const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
  const rec = new MediaRecorder(mic), parts: Blob[] = [];
  rec.ondataavailable = (e) => parts.push(e.data);
  const ended = new Promise<void>((r) => { rec.onstop = () => r(); });
  rec.start();
  return async () => {
    rec.stop(); await ended;
    mic.getTracks().forEach((t) => t.stop());
    const ctx = new OfflineAudioContext(1, 16000, 16000);
    const sound = await ctx.decodeAudioData(await new Blob(parts, { type: rec.mimeType }).arrayBuffer()); // decoding also resamples to 16 kHz
    const pcm = sound.getChannelData(0), out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const word = (at: number, s: string) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
    word(0, "RIFF"); out.setUint32(4, 36 + pcm.length * 2, true); word(8, "WAVEfmt "); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
    out.setUint32(24, 16000, true); out.setUint32(28, 32000, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true); word(36, "data"); out.setUint32(40, pcm.length * 2, true);
    pcm.forEach((v, i) => out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 32767, true));
    return new Blob([out], { type: "audio/wav" });
  };
}
