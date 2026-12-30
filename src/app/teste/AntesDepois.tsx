'use client';

import React, { useEffect, useRef, useState } from 'react';
import { MoveHorizontal } from 'lucide-react';
import { cn } from '@/lib/utils';

// Cada arquivo traz o antes em cima e o depois embaixo. Num arquivo só, os dois lados do vídeo nunca saem de sincronia.

const PARES = [
  { id: 'desenho', aba: 'Rascunho', src: '/media/teste/par-desenho.webp', foco: 0.12, titulo: 'Rascunho vira personagem', texto: 'Um desenho a lápis, fotografado com o celular.', antes: 'Desenho', depois: 'Com IA' },
  { id: 'estadio', aba: 'Estádio', src: '/media/teste/par-estadio.mp4', foco: 0.5, titulo: 'Arquibancada vazia lota', texto: 'A gravação é real. A torcida foi criada com IA.', antes: 'Gravado', depois: 'Com IA' },
  { id: 'fogo', aba: 'Floresta', src: '/media/teste/par-fogo.mp4', foco: 0.85, titulo: 'Trilha verde vira cena de filme', texto: 'O fogo e a fumaça só existem na tela.', antes: 'Gravado', depois: 'Com IA' },
] as const;

export function AntesDepois() {
  const [aba, setAba] = useState<string>('desenho');
  return (
    <div className="space-y-5">
      <div role="group" aria-label="Escolha o exemplo" className="md:hidden grid grid-cols-3 gap-1 p-1 rounded-2xl bg-white/[0.07]">
        {PARES.map(p => (
          <button key={p.id} type="button" aria-pressed={aba === p.id} onClick={() => setAba(p.id)} className={cn('py-3 rounded-xl text-sm font-semibold transition-colors', aba === p.id ? 'bg-brand-neon text-[#03140d]' : 'text-gray-300')}>{p.aba}</button>
        ))}
      </div>
      <div className="grid md:grid-cols-3 gap-5">
        {PARES.map(p => (
          <figure key={p.id} className={cn('space-y-4', aba !== p.id && 'hidden md:block')}>
            <Palco par={p} />
            <figcaption>
              <span className="block text-xl font-bold text-white leading-tight">{p.titulo}</span>
              <span className="block mt-1 text-gray-400">{p.texto}</span>
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

function Palco({ par }: { par: typeof PARES[number] }) {
  const caixa = useRef<HTMLDivElement>(null);
  const tela = useRef<HTMLCanvasElement>(null);
  const fonte = useRef<HTMLVideoElement & HTMLImageElement>(null);
  const alca = useRef<HTMLDivElement>(null);
  const pos = useRef(50);
  const tocado = useRef(false);
  const ehVideo = par.src.endsWith('.mp4');

  useEffect(() => {
    const c = caixa.current!, cv = tela.current!, f = fonte.current!;
    const ctx = cv.getContext('2d')!;
    const parado = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let quadro = 0;

    const desenha = (t: number) => {
      if (!alca.current) return; // a página já saiu da tela
      quadro = requestAnimationFrame(desenha);
      // Enquanto ninguém mexe, a divisória passeia sozinha para mostrar que existe um antes e um depois.
      if (!tocado.current && !parado) pos.current = 50 + 40 * Math.sin(t / 1500);
      const p = pos.current;
      alca.current.style.left = `${p}%`;
      alca.current.setAttribute('aria-valuenow', String(Math.round(p)));
      const lw = ehVideo ? f.videoWidth : f.naturalWidth, lh = (ehVideo ? f.videoHeight : f.naturalHeight) / 2;
      if (!lw || (ehVideo && f.readyState < 2)) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      const escala = Math.max(w / lw, h / lh);
      const sw = w / escala, sh = h / escala, sx = (lw - sw) / 2, sy = (lh - sh) * par.foco;
      const corte = (w * p) / 100, fatia = sw * (p / 100);
      if (p > 0) ctx.drawImage(f, sx, sy, fatia, sh, 0, 0, corte, h);
      if (p < 100) ctx.drawImage(f, sx + fatia, lh + sy, sw - fatia, sh, corte, 0, w - corte, h);
    };

    const io = new IntersectionObserver(([e]) => {
      cancelAnimationFrame(quadro);
      if (e.isIntersecting) {
        if (ehVideo) { f.preload = 'auto'; if (parado) f.load(); else f.play().catch(() => {}); }
        quadro = requestAnimationFrame(desenha);
      } else if (ehVideo) f.pause();
    }, { rootMargin: '150px' });
    io.observe(c);
    return () => { io.disconnect(); cancelAnimationFrame(quadro); };
  }, [ehVideo, par.foco]);

  const move = (x: number) => {
    const r = caixa.current!.getBoundingClientRect();
    tocado.current = true;
    pos.current = Math.min(100, Math.max(0, ((x - r.left) / r.width) * 100));
  };
  const tecla = (e: React.KeyboardEvent) => {
    const passo = { ArrowLeft: -5, ArrowRight: 5, Home: -100, End: 100 }[e.key];
    if (!passo) return;
    e.preventDefault();
    tocado.current = true;
    pos.current = Math.min(100, Math.max(0, pos.current + passo));
  };

  return (
    <div ref={caixa} className="relative aspect-[4/5] rounded-3xl overflow-hidden bg-white/5 cursor-ew-resize select-none touch-pan-y"
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); move(e.clientX); }}
      onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e.clientX); }}>
      {ehVideo
        ? <video ref={fonte} src={par.src} muted loop playsInline preload="none" aria-hidden className="absolute inset-0 w-full h-full opacity-0" />
        // eslint-disable-next-line @next/next/no-img-element
        : <img ref={fonte} src={par.src} alt="" loading="lazy" className="absolute inset-0 w-full h-full opacity-0" />}
      <canvas ref={tela} className="absolute inset-0 w-full h-full" />
      <span className="absolute left-3 top-3 px-3 py-1.5 rounded-full bg-black/60 text-xs font-semibold text-white">{par.antes}</span>
      <span className="absolute right-3 top-3 px-3 py-1.5 rounded-full bg-brand-neon text-xs font-bold text-[#03140d]">{par.depois}</span>
      <div ref={alca} role="slider" tabIndex={0} aria-label={`${par.titulo}: compare antes e depois`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={50} onKeyDown={tecla}
        className="absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 bg-white outline-none group">
        <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-white text-[#03140d] flex items-center justify-center shadow-xl group-focus-visible:ring-4 ring-brand-emerald"><MoveHorizontal className="w-5 h-5" /></span>
      </div>
    </div>
  );
}
