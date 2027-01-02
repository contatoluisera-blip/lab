'use client';

import React, { useRef, useState } from 'react';
import { ref as storageRef, uploadBytes } from 'firebase/storage';
import { Loader2, Upload, X } from 'lucide-react';
import { storage } from '@/lib/firebase';
import { callTool } from '@/lib/client/api';
import { GEN_LIMITS } from '@/lib/generation';
import type { ConnectorReference } from '@/lib/conector';
import { cn } from '@/lib/utils';

const MAX_MB = GEN_LIMITS.imageMaxBytes / 1024 / 1024;

/** JPG e PNG vão como estão. Outros formatos que o navegador abre viram PNG, porque o Storage só aceita os dois. */
async function toUploadable(file: File): Promise<{ blob: Blob; type: 'image/jpeg' | 'image/png' }> {
  if (file.type === 'image/jpeg' || file.type === 'image/png') return { blob: file, type: file.type };
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error(`"${file.name}" não é uma imagem que dá para usar. Envie JPG, PNG ou WEBP.`);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/png'));
  if (!blob) throw new Error(`Não foi possível preparar "${file.name}".`);
  return { blob, type: 'image/png' };
}

async function uploadReference(uid: string, file: File) {
  const { blob, type } = await toUploadable(file);
  if (blob.size > GEN_LIMITS.imageMaxBytes) throw new Error(`"${file.name}" passa de ${MAX_MB} MB.`);
  const path = `gen-inputs/${uid}/ref_${crypto.randomUUID()}-original.${type === 'image/png' ? 'png' : 'jpg'}`;
  await uploadBytes(storageRef(storage, path), blob, { contentType: type });
  await callTool('/api/conector', { action: 'add-reference', path, name: file.name });
}

/** Imagens que o Claude pode usar nos pedidos: as enviadas aqui e as mandadas na conversa. */
export function ReferencesSection({ uid, references, onChange }: { uid: string; references: ConnectorReference[]; onChange: () => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(0);
  const [removing, setRemoving] = useState('');
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');

  const send = async (files: File[]) => {
    if (!files.length || sending) return;
    setError('');
    const problems: string[] = [];
    for (let i = 0; i < files.length; i++) {
      setSending(files.length - i);
      try {
        await uploadReference(uid, files[i]);
      } catch (e) {
        problems.push(e instanceof Error && e.message ? e.message : `Não foi possível enviar "${files[i].name}".`);
      }
    }
    await onChange();
    setSending(0);
    setError(problems.join(' '));
  };

  const remove = async (r: ConnectorReference) => {
    setRemoving(r.id);
    setError('');
    try {
      await callTool('/api/conector', { action: 'remove-reference', id: r.id });
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Não foi possível remover agora.');
    }
    await onChange();
    setRemoving('');
  };

  return (
    <section className="space-y-4" aria-labelledby="referencias">
      <div className="space-y-1">
        <h2 id="referencias" className="text-xl font-semibold text-white">Suas referências</h2>
        <p className="text-sm text-gray-400">Suba aqui e diga no Claude “use a imagem que eu subi”. As que você manda na conversa também aparecem aqui.</p>
      </div>
      {error && <p role="alert" className="text-sm text-amber-300">{error}</p>}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3"
        onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
        onDrop={e => { e.preventDefault(); setDragging(false); send(Array.from(e.dataTransfer.files || [])); }}>
        <button type="button" onClick={() => input.current?.click()} disabled={!!sending}
          className={cn('flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-3 text-sm text-gray-300 hover:border-brand-emerald/60 hover:text-white',
            references.length ? 'aspect-square' : 'col-span-full min-h-28',
            dragging ? 'border-brand-emerald bg-brand-emerald/10' : 'border-white/20')}>
          {sending ? <Loader2 className="w-5 h-5 animate-spin" /> : <Upload className="w-5 h-5" />}
          <span aria-live="polite">{sending ? `Enviando ${sending}` : 'Subir imagens'}</span>
        </button>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden aria-label="Escolher imagens de referência"
          onChange={e => { send(Array.from(e.target.files || [])); e.target.value = ''; }} />
        {references.map(r => (
          <figure key={r.id} className="space-y-1.5">
            <div className="relative aspect-square overflow-hidden rounded-xl border border-white/10 bg-white/5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={r.url} alt={r.name} loading="lazy" className="h-full w-full object-contain" />
              <button type="button" onClick={() => remove(r)} disabled={!!removing} aria-label={`Remover ${r.name}`}
                className="absolute right-1.5 top-1.5 rounded-lg bg-black/70 p-2 text-gray-200 hover:text-white">
                {removing === r.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />}
              </button>
            </div>
            <figcaption className="truncate text-xs text-gray-400" title={r.name}>{r.name}</figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
