// ─────────────────────────────────────────────────────────────
// Duração de um vídeo MP4/MOV guardado no Storage, lida do cabeçalho (caixa moov/mvhd).
// Lê só os cabeçalhos das caixas, por trechos: não baixa o vídeo inteiro.
// Serve para cobrar os segundos dos vídeos de referência pelo arquivo, não pelo que a tela diz.
// ─────────────────────────────────────────────────────────────

import { adminStorage } from '@/lib/firebase/admin';

/** Duração em segundos, ou null se o arquivo não for um MP4/MOV legível. */
export async function storedVideoSeconds(path: string): Promise<number | null> {
  const file = adminStorage.bucket().file(path);
  const [meta] = await file.getMetadata();
  const size = Number(meta.size || 0);
  let pos = 0;
  for (let i = 0; i < 64 && pos + 8 <= size; i++) {
    const [head] = await file.download({ start: pos, end: Math.min(size, pos + 16) - 1 });
    if (head.length < 8) return null;
    let boxSize = head.readUInt32BE(0);
    const type = head.toString('latin1', 4, 8);
    let header = 8;
    if (boxSize === 1) {
      if (head.length < 16) return null;
      boxSize = Number(head.readBigUInt64BE(8));
      header = 16;
    } else if (boxSize === 0) {
      boxSize = size - pos;
    }
    if (boxSize < header) return null;
    if (type === 'moov') {
      const [moov] = await file.download({ start: pos + header, end: Math.min(size, pos + boxSize) - 1 });
      return mvhdSeconds(moov);
    }
    pos += boxSize;
  }
  return null;
}

function mvhdSeconds(moov: Buffer): number | null {
  let off = 0;
  while (off + 8 <= moov.length) {
    const size = moov.readUInt32BE(off);
    const type = moov.toString('latin1', off + 4, off + 8);
    if (type === 'mvhd') {
      const version = moov[off + 8];
      const base = off + 12;
      const timescale = version === 1 ? moov.readUInt32BE(base + 16) : moov.readUInt32BE(base + 8);
      const duration = version === 1 ? Number(moov.readBigUInt64BE(base + 20)) : moov.readUInt32BE(base + 12);
      return timescale > 0 ? duration / timescale : null;
    }
    if (size < 8) return null;
    off += size;
  }
  return null;
}
