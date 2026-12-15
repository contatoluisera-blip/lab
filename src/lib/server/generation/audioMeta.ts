// ─────────────────────────────────────────────────────────────
// Duração de um áudio guardado no Storage (MP3, WAV ou M4A), lida dos cabeçalhos.
// Lê só o começo do arquivo: não baixa o áudio inteiro. Serve para cobrar o Kling AI Avatar,
// que a KIE cobra por segundo de áudio (o vídeo dura o mesmo que o áudio).
// ─────────────────────────────────────────────────────────────

import { adminStorage } from '@/lib/firebase/admin';
import { storedVideoSeconds } from './videoMeta';

const HEAD_BYTES = 64 * 1024;

/** Duração em segundos, ou null se o formato não for reconhecido. */
export async function storedAudioSeconds(path: string): Promise<number | null> {
  const file = adminStorage.bucket().file(path);
  const [meta] = await file.getMetadata();
  const size = Number(meta.size || 0);
  const type = String(meta.contentType || '');
  if (/audio\/(mp4|x-m4a|m4a|aac)/.test(type)) return storedVideoSeconds(path);
  const [head] = await file.download({ start: 0, end: Math.min(size, HEAD_BYTES) - 1 });
  if (head.toString('latin1', 4, 8) === 'ftyp') return storedVideoSeconds(path);
  return audioSecondsFromHead(head, size);
}

/** Duração de um WAV ou MP3 a partir do começo do arquivo (`head`) e do tamanho total. */
export function audioSecondsFromHead(head: Buffer, size: number): number | null {
  if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WAVE') return wavSeconds(head, size);
  return mp3Seconds(head, size);
}

/** WAV: bytes por segundo do bloco "fmt " e tamanho do bloco "data". */
function wavSeconds(buf: Buffer, fileSize: number): number | null {
  let off = 12;
  let byteRate = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString('latin1', off, off + 4);
    const len = buf.readUInt32LE(off + 4);
    if (id === 'fmt ' && off + 16 <= buf.length) byteRate = buf.readUInt32LE(off + 16);
    if (id === 'data') {
      if (!byteRate) return null;
      // Gravações em andamento às vezes deixam o tamanho zerado ou no máximo: usa o resto do arquivo.
      const dataLen = len === 0 || len === 0xffffffff || off + 8 + len > fileSize ? fileSize - off - 8 : len;
      return dataLen / byteRate;
    }
    off += 8 + len + (len % 2);
  }
  return null;
}

const MPEG_BITRATES: Record<string, number[]> = {
  // [versão-camada] → kbps por índice
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-3': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MPEG_RATES: Record<number, number[]> = { 1: [44100, 48000, 32000], 2: [22050, 24000, 16000], 25: [11025, 12000, 8000] };

/** MP3: pula a tag ID3, lê o primeiro quadro e usa o cabeçalho Xing/Info/VBRI (VBR) ou o bitrate (CBR). */
function mp3Seconds(buf: Buffer, fileSize: number): number | null {
  let start = 0;
  if (buf.toString('latin1', 0, 3) === 'ID3') {
    const tagSize = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
    start = 10 + tagSize + (buf[5] & 0x10 ? 10 : 0);
  }
  // Procura a sincronia do primeiro quadro (a tag pode passar do trecho lido: aí não dá para medir).
  let off = start;
  for (; off + 4 <= buf.length; off++) {
    if (buf[off] === 0xff && (buf[off + 1] & 0xe0) === 0xe0) {
      const versionBits = (buf[off + 1] >> 3) & 3;
      const layerBits = (buf[off + 1] >> 1) & 3;
      const brIdx = buf[off + 2] >> 4;
      const srIdx = (buf[off + 2] >> 2) & 3;
      if (versionBits !== 1 && layerBits === 1 && brIdx > 0 && brIdx < 15 && srIdx < 3) break;
    }
  }
  if (off + 4 > buf.length) return null;
  const versionBits = (buf[off + 1] >> 3) & 3; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
  const version = versionBits === 3 ? 1 : versionBits === 2 ? 2 : 25;
  const bitrate = MPEG_BITRATES[version === 1 ? '1-3' : '2-3'][buf[off + 2] >> 4] * 1000;
  const sampleRate = MPEG_RATES[version][(buf[off + 2] >> 2) & 3];
  const mono = (buf[off + 3] >> 6) === 3;
  const samplesPerFrame = version === 1 ? 1152 : 576;

  // Xing/Info fica logo após o cabeçalho e as informações laterais; VBRI, 32 bytes depois do cabeçalho.
  const side = version === 1 ? (mono ? 17 : 32) : (mono ? 9 : 17);
  const xingAt = off + 4 + side;
  const tag = buf.toString('latin1', xingAt, xingAt + 4);
  if ((tag === 'Xing' || tag === 'Info') && xingAt + 12 <= buf.length && (buf.readUInt32BE(xingAt + 4) & 1)) {
    const frames = buf.readUInt32BE(xingAt + 8);
    if (frames > 0) return (frames * samplesPerFrame) / sampleRate;
  }
  if (buf.toString('latin1', off + 36, off + 40) === 'VBRI' && off + 50 <= buf.length) {
    const frames = buf.readUInt32BE(off + 36 + 14);
    if (frames > 0) return (frames * samplesPerFrame) / sampleRate;
  }
  if (!bitrate) return null;
  // Taxa constante: o tamanho do áudio pelo bitrate (sem a tag ID3v1 de 128 bytes do fim).
  return ((fileSize - off - 128) * 8) / bitrate;
}
