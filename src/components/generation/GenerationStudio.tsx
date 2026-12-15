'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { collection, doc, getDoc, onSnapshot, query, where } from 'firebase/firestore';
import { ref as storageRef, uploadBytes } from 'firebase/storage';
import {
  Clapperboard, Coins, Copy, Download, FileDown, ImageIcon, Loader2, Repeat2, Sparkles, Wand2, Film, AlertTriangle, ShieldAlert,
} from 'lucide-react';
import { db, storage } from '@/lib/firebase';
import { useAuth } from '@/context/AuthContext';
import { useUserProfile } from '@/context/UserProfileContext';
import { callTool } from '@/lib/client/api';
import { setGenHandoff, takeGenHandoff } from '@/lib/client/handoff';
import { useProjectContext, withProject } from '@/lib/client/project';
import { ProjectBar } from '@/components/montagem/ProjectBar';
import { ensurePromptFits } from '@/lib/client/promptFit';
import { compactStoredImage } from '@/lib/client/imageInput';
import {
  GEN_LIMITS, GEN_MODES, GEN_TERMS_VERSION, GenConfig, GenJob, GenKind, GenMode, STATUS_LABEL,
  getModel, maxImagesFor, modelsFor, normalizeConfig, optionsFor, quote, refVideoSeconds,
} from '@/lib/generation';
import { PROMPT_MODES, PromptMode } from '@/lib/promptStudio';
import { AspectGlyph, Chip, ImageSlot, InputSlotState, ModelCard, RefAudioList, RefVideoList, StepHeader, VideoSlot } from './parts';
import { planMultiPick, skippedNotice } from '@/lib/client/multiPick';
import { Viewfinder } from './Viewfinder';
import { TermsModal } from './TermsModal';
import { PromptImport, SavedPrompt } from './PromptImport';

/** Esta tela gera imagem e vídeo; trilha fica na Montagem. */
type StudioKind = Exclude<GenKind, 'audio'>;

/** Prompts do Gerador que servem para cada aba. */
const IMPORTABLE: Record<StudioKind, PromptMode[]> = { image: ['t2i', 'i2i'], video: ['i2v', 'r2v', 'v2v'] };

const COPY: Record<StudioKind, { title: string; subtitle: string; cta: string; tool: 'gen-image' | 'gen-video' }> = {
  image: {
    title: 'Gerar imagem',
    subtitle: 'Frames, capas e cenas estáticas com os melhores modelos de imagem. Direção no Gerador de Prompts, geração aqui.',
    cta: 'Gerar imagem',
    tool: 'gen-image',
  },
  video: {
    title: 'Gerar vídeo',
    subtitle: 'Cenas a partir de um frame, de um texto ou de um vídeo seu. Direção no Gerador de Prompts, geração aqui.',
    cta: 'Gerar cena',
    tool: 'gen-video',
  },
};

/** Converte para JPEG de até 2048px (os provedores aceitam JPG/PNG; WEBP vira JPG). */
async function toJpeg(file: File, max = 2048): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.92);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function dataUrlToBlob(dataUrl: string) {
  const [head, body] = dataUrl.split(',');
  const type = head.match(/data:([^;]+)/)?.[1] || 'image/jpeg';
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

async function videoInfo(file: File): Promise<{ duration: number; width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.src = url;
    await new Promise<void>((resolve, reject) => { v.onloadedmetadata = () => resolve(); v.onerror = () => reject(new Error('Não foi possível ler este vídeo. Use MP4 ou MOV.')); });
    return { duration: v.duration || 0, width: v.videoWidth, height: v.videoHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Modelos que aceitam vídeo de referência, para a dica na tela. */
const VIDEO_REF_MODELS = (() => {
  const names = modelsFor('video', 'r2v').filter(m => m.refVideos).map(m => m.name);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} ou ${names[names.length - 1]}` : names[0] || '';
})();

const videoDuration = async (file: File) => (await videoInfo(file)).duration;

type RefVideo = { file: File; preview: string; duration: number; width: number; height: number };
type RefAudio = { file: File; name: string; preview: string; duration: number };

/** Modelos que aceitam áudio de referência, para a dica na tela. */
const AUDIO_REF_MODELS = modelsFor('video', 'r2v').filter(m => m.refAudios).map(m => m.name).join(' ou ');

/** Duração de um áudio lida pelo navegador. */
async function audioDuration(file: File): Promise<number> {
  const url = URL.createObjectURL(file);
  try {
    const a = document.createElement('audio');
    a.preload = 'metadata';
    a.src = url;
    await new Promise<void>((resolve, reject) => { a.onloadedmetadata = () => resolve(); a.onerror = () => reject(new Error('audio')); });
    return a.duration || 0;
  } finally {
    URL.revokeObjectURL(url);
  }
}
/** MP3 ou WAV, pelo tipo ou, se o navegador não informar, pela extensão. */
const audioType = (file: File) => {
  const t = file.type.toLowerCase();
  if (/^audio\/(mpeg|mp3)$/.test(t) || (!t && /\.mp3$/i.test(file.name))) return 'audio/mpeg';
  if (/^audio\/(wav|x-wav|wave|vnd\.wave)$/.test(t) || (!t && /\.wav$/i.test(file.name))) return 'audio/wav';
  if (/^audio\/(mp4|x-m4a|m4a)$/.test(t) || /\.m4a$/i.test(file.name)) return 'audio/mp4';
  return '';
};
const audioExt = (type: string) => (type === 'audio/wav' ? 'wav' : type === 'audio/mp4' ? 'm4a' : 'mp3');

/** O que impede este vídeo de servir de referência no modelo ('' = serve). */
function refVideoProblem(v: { duration: number; width: number; height: number }, spec: NonNullable<ReturnType<typeof getModel>>['refVideos']) {
  if (!spec) return '';
  if (v.duration < spec.minSeconds - 0.1) return `tem ${v.duration.toFixed(1)} s e precisa de pelo menos ${spec.minSeconds} s.`;
  if (v.duration > spec.maxSeconds + 0.3) return `tem ${v.duration.toFixed(1)} s. Corte um trecho de até ${spec.maxSeconds} s.`;
  const px = v.width * v.height;
  if (px && spec.maxPixels && px > spec.maxPixels) return `está em ${v.width}×${v.height}. Este modelo só aceita vídeo de 480p a 720p: exporte em 720p.`;
  if (px && spec.minPixels && px < spec.minPixels) return `está em ${v.width}×${v.height}, abaixo do mínimo deste modelo (480p).`;
  return '';
}

async function download(url: string, name: string) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error();
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  } catch {
    window.open(url, '_blank', 'noopener');
  }
}

export function GenerationStudio({ kind }: { kind: StudioKind }) {
  const { user } = useAuth();
  const router = useRouter();
  const { userProfile, account, refreshProfile, hasToolAccess, canUseTool } = useUserProfile();
  const copy = COPY[kind];
  const modes = GEN_MODES[kind];

  const [mode, setMode] = useState<GenMode>(modes[0].id);
  const available = useMemo(() => modelsFor(kind, mode), [kind, mode]);
  const [modelId, setModelId] = useState<string>(available[0].id);
  const model = available.find(m => m.id === modelId) || available[0];
  const [showAllModels, setShowAllModels] = useState(false);
  // Recomendados (e o escolhido, se não for um deles) primeiro; o resto agrupado por empresa.
  const featured = useMemo(() => available.filter(m => m.featured || m.id === model.id), [available, model.id]);
  const families = useMemo(() => {
    const groups = new Map<string, typeof available>();
    for (const m of available) groups.set(m.family || 'Outros', [...(groups.get(m.family || 'Outros') || []), m]);
    return [...groups.entries()];
  }, [available]);
  const [configs, setConfigs] = useState<Record<string, GenConfig>>({});
  /** Vídeos de referência (Referências → vídeo). Ficam guardados ao trocar de modelo; só vão nos que aceitam. */
  const [refVideos, setRefVideos] = useState<RefVideo[]>([]);
  const refSpec = mode === 'r2v' ? model.refVideos : undefined;
  const sentRefVideos = refSpec ? refVideos : [];
  /** Áudios de referência (HappyWan). Também ficam guardados ao trocar de modelo. */
  const [refAudios, setRefAudios] = useState<RefAudio[]>([]);
  const audioSpec = mode === 'r2v' ? model.refAudios : undefined;
  const sentRefAudios = audioSpec ? refAudios : [];
  /** Avatar falante: o áudio de fala (o vídeo dura o mesmo que ele). */
  const [avatarAudio, setAvatarAudio] = useState<RefAudio | null>(null);
  const avatarSpec = mode === 'avatar' ? model.avatarAudio : undefined;
  const config = normalizeConfig(model, {
    ...(configs[model.id] || model.defaults),
    refSeconds: sentRefVideos.length ? refVideoSeconds(sentRefVideos.map(v => v.duration)) : undefined,
    audioSeconds: mode === 'avatar' && avatarAudio ? avatarAudio.duration : undefined,
  }, mode);
  const setConfig = (patch: GenConfig) => setConfigs(prev => ({ ...prev, [model.id]: { ...config, ...patch } }));
  const price = quote(model, config, mode);
  const modeOpts = optionsFor(model, mode);
  /** Custo em créditos se esta opção for escolhida (mostra a escada de qualidade). */
  const costIf = (patch: GenConfig) => quote(model, { ...config, ...patch }, mode).credits;
  const hintWith = (hint: string | undefined, credits: number) => `${hint ? `${hint} · ` : ''}${credits} cr`;

  const [prompt, setPrompt] = useState('');
  const [negative, setNegative] = useState('');
  const [source, setSource] = useState<{ id?: string | null; label: string } | null>(null);
  const [slots, setSlots] = useState<(InputSlotState | null)[]>([]);
  const [video, setVideo] = useState<{ file: File; preview: string; duration: number } | null>(null);
  const [busy, setBusy] = useState<number | 'video' | 'refVideo' | 'refAudio' | 'avatarAudio' | null>(null);

  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [showImport, setShowImport] = useState(false);

  const [jobs, setJobs] = useState<GenJob[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [positions, setPositions] = useState<Record<string, number | null>>({});
  const termsOk = useRef(false);
  const projectCtx = useProjectContext();
  /** Desmarcado na barra do projeto: a geração fica avulsa, sem tocar na cena. */
  const [linkToScene, setLinkToScene] = useState(true);
  const sceneCtx = linkToScene ? projectCtx : null;

  // Aberto a partir de uma cena do Projeto de vídeo: o prompt da cena entra se o campo estiver vazio.
  const sceneKey = projectCtx?.scene?.id;
  useEffect(() => {
    const scene = projectCtx?.scene;
    if (!scene) return;
    const scenePrompt = kind === 'image' ? scene.framePrompt : scene.motionPrompt;
    const promptId = kind === 'image' ? scene.framePromptId : scene.motionPromptId;
    if (!scenePrompt || prompt) return;
    setPrompt(scenePrompt);
    setSource({ id: promptId, label: `Cena ${projectCtx!.sceneIndex + 1} do projeto` });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneKey, kind]);

  // Entradas por modo, até o limite do provedor para este modelo (e duração, no Kling 4.0).
  const maxInputs = maxImagesFor(model, mode, config);
  const slotDefs = useMemo(() => {
    if (mode === 'i2v') {
      // Ordem dos espaços: inicial, final e, quando o modelo aceita, os intermediários.
      const frames = [{ label: 'Frame inicial', required: true }, { label: 'Frame final', required: false }];
      const middles = Array.from({ length: Math.max(0, maxInputs - 2) }, (_, i) => ({ label: `Intermediário ${i + 1}`, required: false }));
      return [...frames, ...middles].slice(0, Math.max(1, maxInputs));
    }
    if (mode === 'i2i') {
      return Array.from({ length: maxInputs }, (_, i) => ({ label: i === 0 ? 'Imagem base' : `Referência ${i + 1}`, required: i === 0 }));
    }
    if (mode === 'avatar') return [{ label: 'Foto do rosto', required: true }];
    if (mode === 'r2v') {
      return Array.from({ length: maxInputs }, (_, i) => ({ label: `Referência ${i + 1}`, required: i === 0 && !sentRefVideos.length && !sentRefAudios.length }));
    }
    return [];
  }, [mode, maxInputs, sentRefVideos.length, sentRefAudios.length]);
  // Os espaços aparecem conforme a pessoa preenche (frame inicial e final sempre à vista).
  const filledCount = slots.slice(0, slotDefs.length).filter(Boolean).length;
  const visibleSlots = mode === 'i2v'
    ? slotDefs.slice(0, Math.min(slotDefs.length, Math.max(2, slots.slice(2, slotDefs.length).filter(Boolean).length + 3)))
    : mode === 'i2i' || mode === 'r2v'
      ? slotDefs.slice(0, Math.min(slotDefs.length, Math.max(2, filledCount + 1)))
      : slotDefs;

  const changeMode = (m: GenMode) => {
    setMode(m);
    setError('');
    setSlots([]);
    if (m !== 'v2v' && video) { URL.revokeObjectURL(video.preview); setVideo(null); }
    if (m !== 'r2v' && refVideos.length) { refVideos.forEach(v => URL.revokeObjectURL(v.preview)); setRefVideos([]); }
    if (m !== 'r2v' && refAudios.length) { refAudios.forEach(a => URL.revokeObjectURL(a.preview)); setRefAudios([]); }
    if (m !== 'avatar' && avatarAudio) { URL.revokeObjectURL(avatarAudio.preview); setAvatarAudio(null); }
    const first = modelsFor(kind, m)[0];
    if (first && !first.modes.includes(m)) setModelId(first.id);
    if (!modelsFor(kind, m).some(x => x.id === modelId)) setModelId(first.id);
  };

  // Chegada de outra ferramenta (Gerador de Prompts, ou "Animar" de uma imagem).
  useEffect(() => {
    const h = takeGenHandoff(kind);
    if (h) {
      setMode(h.mode);
      const ms = modelsFor(kind, h.mode);
      setModelId(h.modelId && ms.some(m => m.id === h.modelId) ? h.modelId : ms[0].id);
      setPrompt(h.prompt || '');
      setNegative(h.negativePrompt || '');
      setSource(h.source === 'prompts' ? { id: h.promptId, label: 'Gerador de Prompts' } : h.source === 'imagens' ? { label: 'Imagem gerada' } : null);
      const list: (InputSlotState | null)[] = [
        ...(h.storedImages || []).map(s => ({ preview: s.preview, path: s.path })),
        ...(h.images || []).map(d => (d ? { preview: d, dataUrl: d } : null)),
      ];
      setSlots(list);
      if (h.video) {
        videoDuration(h.video).then(duration => setVideo({ file: h.video!, preview: URL.createObjectURL(h.video!), duration })).catch(() => {});
      }
      return;
    }
    // Link direto com um prompt salvo: ?prompt=<id>
    const id = new URLSearchParams(window.location.search).get('prompt');
    if (id && user) {
      getDoc(doc(db, 'prompts', id)).then(snap => {
        if (!snap.exists() || snap.data().userId !== user.uid) return;
        applySaved({ id: snap.id, ...(snap.data() as any) });
      }).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, user]);

  // Histórico em tempo real (só desta aba).
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'gen_jobs'), where('uid', '==', user.uid), where('kind', '==', kind));
    return onSnapshot(q, snap => {
      const list = snap.docs.map(d => ({ id: d.id, ...(d.data() as Omit<GenJob, 'id'>) }))
        .sort((a, b) => b.id.localeCompare(a.id))
        .slice(0, 40);
      setJobs(list);
    }, err => console.error('[gen] histórico', err));
  }, [user, kind]);

  // Enquanto houver geração em andamento: empurra a fila e confere o status a cada 15 s.
  const activeCount = jobs.filter(j => j.active).length;
  const prevActive = useRef(0);
  useEffect(() => {
    if (prevActive.current > activeCount) refreshProfile(); // terminou ou falhou: saldo pode ter mudado (estorno)
    prevActive.current = activeCount;
    if (!activeCount) return;
    let stop = false;
    const tick = async () => {
      try {
        const r = await callTool<{ positions: Record<string, number | null> }>('/api/gen/status', {});
        if (!stop) setPositions(r.data.positions || {});
      } catch { /* a próxima volta tenta de novo */ }
    };
    tick();
    const t = setInterval(tick, 15_000);
    return () => { stop = true; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCount]);

  const selected = jobs.find(j => j.id === selectedId) || jobs[0] || null;

  const applySaved = (p: SavedPrompt) => {
    const genMode = p.mode as GenMode;
    if (modes.some(m => m.id === genMode)) changeMode(genMode);
    setPrompt(p.result.prompt);
    setNegative(p.result.negativePrompt || '');
    setSource({ id: p.id, label: PROMPT_MODES.find(m => m.id === p.mode)?.label || 'Gerador de Prompts' });
    setShowImport(false);
  };

  const pickImages = async (index: number, files: File[]) => {
    const valid = files.filter(f => /^image\/(jpeg|png|webp)$/.test(f.type));
    if (!valid.length) { setError('Envie a imagem em JPG, PNG ou WEBP.'); return; }
    const { assignments, skipped } = planMultiPick({
      files: valid, start: index, max: slotDefs.length, isFilled: i => !!slots[i], frames: mode === 'i2v',
    });
    setBusy(index);
    try {
      const done = await Promise.all(assignments.map(async a => ({ index: a.index, dataUrl: await toJpeg(a.file) })));
      setSlots(prev => {
        const next = [...prev];
        for (const d of done) next[d.index] = { preview: d.dataUrl, dataUrl: d.dataUrl };
        return next;
      });
      const notes = [valid.length < files.length ? 'Só JPG, PNG ou WEBP entram; os outros arquivos ficaram de fora.' : '', skippedNotice(skipped, slotDefs.length)].filter(Boolean);
      setError(notes.join(' '));
    } catch {
      setError('Não foi possível ler uma das imagens. Tente outro arquivo.');
    } finally {
      setBusy(null);
    }
  };

  const pickVideo = async (file?: File) => {
    if (!file) return;
    if (!/^video\/(mp4|quicktime)$/.test(file.type)) { setError('Envie o vídeo em MP4 ou MOV.'); return; }
    if (file.size > GEN_LIMITS.videoMaxBytes) { setError(`O vídeo passa de ${GEN_LIMITS.videoMaxBytes / 1024 / 1024} MB. Exporte um trecho menor ou em resolução mais baixa.`); return; }
    setBusy('video');
    try {
      const duration = await videoDuration(file);
      if (duration > GEN_LIMITS.videoMaxSeconds + 0.3) throw new Error(`O vídeo tem ${duration.toFixed(1)} s. Corte um trecho de até ${GEN_LIMITS.videoMaxSeconds} s.`);
      if (duration < GEN_LIMITS.videoMinSeconds) throw new Error(`O vídeo precisa ter pelo menos ${GEN_LIMITS.videoMinSeconds} s.`);
      if (video) URL.revokeObjectURL(video.preview);
      setVideo({ file, preview: URL.createObjectURL(file), duration });
      setError('');
    } catch (e: any) {
      setError(e.message || 'Não foi possível ler este vídeo.');
    } finally {
      setBusy(null);
    }
  };

  const pickRefVideos = async (files: File[]) => {
    if (!refSpec || !files.length) return;
    const notes: string[] = [];
    const room = refSpec.max - refVideos.length;
    if (files.length > room) notes.push(`Este modelo aceita até ${refSpec.max} vídeos de referência. ${files.length - room === 1 ? 'Um ficou' : `${files.length - room} ficaram`} de fora.`);
    setBusy('refVideo');
    const added: RefVideo[] = [];
    try {
      for (const file of files.slice(0, Math.max(0, room))) {
        if (!/^video\/(mp4|quicktime)$/.test(file.type)) { notes.push(`${file.name}: envie em MP4 ou MOV.`); continue; }
        const maxBytes = refSpec.maxBytes || GEN_LIMITS.refVideoMaxBytes;
        if (file.size > maxBytes) { notes.push(`${file.name}: passa de ${maxBytes / 1024 / 1024} MB. Exporte um trecho menor ou em 720p.`); continue; }
        try {
          const info = await videoInfo(file);
          const problem = refVideoProblem(info, refSpec);
          if (problem) { notes.push(`${file.name}: ${problem}`); continue; }
          added.push({ file, preview: URL.createObjectURL(file), ...info });
        } catch {
          notes.push(`${file.name}: não foi possível ler este vídeo. Use MP4 ou MOV.`);
        }
      }
      const total = refVideoSeconds([...refVideos, ...added].map(v => v.duration));
      if (total > refSpec.maxTotalSeconds) notes.push(`Os vídeos somam ${total} s e este modelo aceita até ${refSpec.maxTotalSeconds} s no total. Tire um vídeo ou use trechos mais curtos.`);
      if (added.length) setRefVideos(prev => [...prev, ...added]);
      setError(notes.join(' '));
    } finally {
      setBusy(null);
    }
  };

  const pickRefAudios = async (files: File[]) => {
    if (!audioSpec || !files.length) return;
    const notes: string[] = [];
    const room = audioSpec.max - refAudios.length;
    if (files.length > room) notes.push(`Este modelo aceita até ${audioSpec.max} áudios de referência. ${files.length - room === 1 ? 'Um ficou' : `${files.length - room} ficaram`} de fora.`);
    setBusy('refAudio');
    const added: RefAudio[] = [];
    try {
      for (const file of files.slice(0, Math.max(0, room))) {
        if (!audioType(file) || audioType(file) === 'audio/mp4') { notes.push(`${file.name}: envie em MP3 ou WAV.`); continue; }
        if (file.size > audioSpec.maxBytes) { notes.push(`${file.name}: passa de ${audioSpec.maxBytes / 1024 / 1024} MB.`); continue; }
        try {
          const duration = await audioDuration(file);
          if (duration < audioSpec.minSeconds - 0.1) { notes.push(`${file.name}: tem ${duration.toFixed(1)} s e precisa de pelo menos ${audioSpec.minSeconds} s.`); continue; }
          if (duration > audioSpec.maxSeconds + 0.3) { notes.push(`${file.name}: tem ${duration.toFixed(1)} s. Corte um trecho de até ${audioSpec.maxSeconds} s.`); continue; }
          added.push({ file, name: file.name, preview: URL.createObjectURL(file), duration });
        } catch {
          notes.push(`${file.name}: não foi possível ler este áudio. Use MP3 ou WAV.`);
        }
      }
      const total = [...refAudios, ...added].reduce((t, a) => t + a.duration, 0);
      if (total > audioSpec.maxTotalSeconds + 0.3) notes.push(`Os áudios somam ${total.toFixed(1)} s e este modelo aceita até ${audioSpec.maxTotalSeconds} s no total. Tire um áudio ou use trechos mais curtos.`);
      if (added.length) setRefAudios(prev => [...prev, ...added]);
      setError(notes.join(' '));
    } finally {
      setBusy(null);
    }
  };

  const pickAvatarAudio = async (files: File[]) => {
    const file = files[0];
    if (!avatarSpec || !file) return;
    setError('');
    if (!audioType(file)) { setError(`${file.name}: envie em MP3, WAV ou M4A.`); return; }
    if (file.size > avatarSpec.maxBytes) { setError(`${file.name}: passa de ${avatarSpec.maxBytes / 1024 / 1024} MB.`); return; }
    setBusy('avatarAudio');
    try {
      const duration = await audioDuration(file);
      if (duration > avatarSpec.maxSeconds + 0.5) { setError(`${file.name}: tem ${Math.round(duration)} s. O avatar vai até ${avatarSpec.maxSeconds / 60} minutos; corte o áudio.`); return; }
      if (avatarAudio) URL.revokeObjectURL(avatarAudio.preview);
      setAvatarAudio({ file, name: file.name, preview: URL.createObjectURL(file), duration });
    } catch {
      setError(`${file.name}: não foi possível ler este áudio. Use MP3, WAV ou M4A.`);
    } finally {
      setBusy(null);
    }
  };

  const removeRefAudio = (index: number) => setRefAudios(prev => {
    const a = prev[index];
    if (a) URL.revokeObjectURL(a.preview);
    return prev.filter((_, i) => i !== index);
  });

  const removeRefVideo = (index: number) => setRefVideos(prev => {
    const v = prev[index];
    if (v) URL.revokeObjectURL(v.preview);
    return prev.filter((_, i) => i !== index);
  });

  const generate = useCallback(async (skipTerms = false) => {
    if (!user) return;
    setError('');
    if (userProfile?.genBlocked) { setError('Sua conta está impedida de gerar por violar os termos de uso. Fale com o suporte.'); return; }
    if (!skipTerms && !termsOk.current && userProfile?.genTerms?.version !== GEN_TERMS_VERSION) { setShowTerms(true); return; }
    if (prompt.trim().length < 3) { setError('Escreva ou importe um prompt antes de gerar.'); return; }
    const missing = slotDefs.find((d, i) => d.required && !slots[i]);
    if (missing) { setError(`Envie a imagem: ${missing.label.toLowerCase()}.`); return; }
    if (mode === 'v2v' && !video) { setError('Envie o vídeo que será transformado.'); return; }
    if (mode === 'avatar' && !avatarAudio) { setError('Envie o áudio de fala do avatar.'); return; }
    if (refSpec && sentRefVideos.length) {
      if (sentRefVideos.length > refSpec.max) { setError(`Este modelo aceita até ${refSpec.max} vídeos de referência. Tire ${sentRefVideos.length - refSpec.max}.`); return; }
      const problem = sentRefVideos.map(v => refVideoProblem(v, refSpec)).find(Boolean);
      if (problem) { setError(`Um dos vídeos não serve para este modelo: ${problem}`); return; }
      const total = refVideoSeconds(sentRefVideos.map(v => v.duration));
      if (total > refSpec.maxTotalSeconds) { setError(`Os vídeos somam ${total} s e este modelo aceita até ${refSpec.maxTotalSeconds} s no total.`); return; }
      if (refSpec.maxCombinedSeconds && total + (config.duration || 0) > refSpec.maxCombinedSeconds) {
        setError(`Neste modelo os vídeos de referência mais a duração do vídeo vão até ${refSpec.maxCombinedSeconds} s. Escolha uma duração menor.`); return;
      }
    }
    if (audioSpec && sentRefAudios.length) {
      if (sentRefAudios.length > audioSpec.max) { setError(`Este modelo aceita até ${audioSpec.max} áudios de referência. Tire ${sentRefAudios.length - audioSpec.max}.`); return; }
      const total = sentRefAudios.reduce((t, a) => t + a.duration, 0);
      if (total > audioSpec.maxTotalSeconds + 0.3) { setError(`Os áudios somam ${total.toFixed(1)} s e este modelo aceita até ${audioSpec.maxTotalSeconds} s no total.`); return; }
    }
    const check = canUseTool(copy.tool, price.credits);
    if (!check.ok) { setError(check.message || 'Não foi possível gerar agora.'); return; }

    setSubmitting(true);
    try {
      const stamp = Date.now();
      const images: string[] = [];
      const filled = slots.slice(0, slotDefs.length);
      // Imagem → vídeo vai na ordem [inicial, ...intermediários, final]; os outros modos, na ordem dos espaços.
      const order = mode === 'i2v'
        ? [0, ...filled.map((_, i) => i).filter(i => i >= 2), 1]
        : filled.map((_, i) => i);
      for (const i of order) {
        const s = filled[i];
        if (!s) continue;
        // Resultado guardado (ex.: frame do projeto): vai uma cópia reduzida, porque PNGs de 8 MB são recusados.
        if (s.path) { images.push(s.preview ? await compactStoredImage(user.uid, s.preview, `${stamp}-${i}`) : s.path); continue; }
        const path = `gen-inputs/${user.uid}/${stamp}-${i}.jpg`;
        await uploadBytes(storageRef(storage, path), dataUrlToBlob(s.dataUrl!), { contentType: 'image/jpeg' });
        images.push(path);
      }
      let videoPath: string | undefined;
      if (mode === 'v2v' && video) {
        videoPath = `gen-inputs/${user.uid}/${stamp}-video.${video.file.type === 'video/quicktime' ? 'mov' : 'mp4'}`;
        await uploadBytes(storageRef(storage, videoPath), video.file, { contentType: video.file.type });
      }
      const refVideoPaths: string[] = [];
      for (const [i, v] of sentRefVideos.entries()) {
        const path = `gen-inputs/${user.uid}/${stamp}-ref-video-${i}.${v.file.type === 'video/quicktime' ? 'mov' : 'mp4'}`;
        await uploadBytes(storageRef(storage, path), v.file, { contentType: v.file.type });
        refVideoPaths.push(path);
      }
      let avatarAudioPath: string | undefined;
      if (mode === 'avatar' && avatarAudio) {
        const type = audioType(avatarAudio.file);
        avatarAudioPath = `gen-inputs/${user.uid}/${stamp}-avatar-audio.${audioExt(type)}`;
        await uploadBytes(storageRef(storage, avatarAudioPath), avatarAudio.file, { contentType: type });
      }
      const refAudioPaths: string[] = [];
      for (const [i, a] of sentRefAudios.entries()) {
        const type = audioType(a.file);
        const path = `gen-inputs/${user.uid}/${stamp}-ref-audio-${i}.${audioExt(type)}`;
        await uploadBytes(storageRef(storage, path), a.file, { contentType: type });
        refAudioPaths.push(path);
      }

      // Prompt trazido da cena ou do Gerador que passou do limite: o Claude enxuga antes de enviar.
      const finalPrompt = await ensurePromptFits(prompt.trim(), negative.trim());
      if (finalPrompt !== prompt.trim()) setPrompt(finalPrompt);
      const res = await callTool<{ id: string; position: number | null }>('/api/gen/create', {
        kind, mode, modelId: model.id, config, prompt: finalPrompt, negativePrompt: negative.trim(),
        inputs: { images, video: videoPath, ...(refVideoPaths.length ? { refVideos: refVideoPaths } : {}), ...(refAudioPaths.length ? { refAudios: refAudioPaths } : {}), ...(avatarAudioPath ? { audio: avatarAudioPath } : {}), ...(mode === 'i2v' ? { lastFrame: !!filled[1] } : {}) }, promptId: source?.id || null,
        projectId: sceneCtx?.project.id || null, sceneId: sceneCtx?.scene?.id || null,
      });
      setSelectedId(res.data.id);
      setPositions(prev => ({ ...prev, [res.data.id]: res.data.position }));
      refreshProfile();
      // Prompt escrito aqui (sem o Gerador de Prompts) também vale como o prompt da cena.
      if (sceneCtx?.scene) {
        const patch = kind === 'image'
          ? { framePrompt: finalPrompt, framePromptId: source?.id || null }
          : { motionPrompt: finalPrompt, motionPromptId: source?.id || null };
        sceneCtx.updateScene(patch).catch(err => console.error('[gen] falha ao ligar o prompt à cena:', err));
      }
    } catch (e: any) {
      if (e.code === 'terms_required') { termsOk.current = false; setShowTerms(true); return; }
      const storageDenied = /storage\/unauthorized|permission/i.test(String(e.code || e.message));
      setError(storageDenied
        ? 'Não foi possível enviar o arquivo. Se continuar, avise o suporte (permissão de armazenamento).'
        : e.message || 'Não foi possível gerar agora. Tente de novo.');
    } finally {
      setSubmitting(false);
    }
  }, [user, userProfile, prompt, negative, slots, slotDefs, mode, video, refSpec, sentRefVideos, audioSpec, sentRefAudios, avatarAudio, canUseTool, copy.tool, price.credits, kind, model.id, config, source, refreshProfile, sceneCtx]);

  /** Resposta à oferta da reserva: aceitou, cobra a diferença; recusou, o crédito volta. */
  const answerFallback = async (job: GenJob, accept: boolean) => {
    setError('');
    try {
      await callTool('/api/gen/fallback', { jobId: job.id, accept });
      refreshProfile();
    } catch (e: any) {
      setError(e.message || 'Não foi possível responder agora. Tente de novo.');
    }
  };

  const reuse = (job: GenJob) => {
    if (modes.some(m => m.id === job.mode)) changeMode(job.mode);
    setModelId(job.modelId);
    setConfigs(prev => ({ ...prev, [job.modelId]: job.config }));
    setPrompt(job.prompt);
    setSource(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const animate = (job: GenJob) => {
    const out = job.outputs?.[0];
    if (!out?.path) return;
    setGenHandoff({ kind: 'video', mode: 'i2v', prompt: '', storedImages: [{ preview: out.url, path: out.path }], source: 'imagens' });
    router.push(withProject('/dashboard/videos?from=imagens', sceneCtx));
  };

  const blocked = !!userProfile?.genBlocked;
  const balanceAfter = account.credits - price.credits;
  const createHref = withProject(`/dashboard/prompt-studio?mode=${mode === 'v2v' || mode === 'i2i' || mode === 't2i' || mode === 'r2v' ? mode : 'i2v'}`, sceneCtx);

  if (!hasToolAccess(copy.tool)) {
    return (
      <div className="max-w-xl mx-auto text-center py-24 space-y-4">
        <h1 className="text-3xl font-bold text-white">{copy.title}</h1>
        <p className="text-gray-400">A geração está disponível para assinantes. Escolha um plano para começar.</p>
        <Link href="/dashboard/billing" className="inline-block glass-button-primary">Ver planos</Link>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-24">
      {projectCtx && <ProjectBar ctx={projectCtx} step={kind === 'video' ? 'Cenas' : 'Frames'} linked={linkToScene} onLinkedChange={setLinkToScene} />}
      {/* Cabeçalho */}
      <header className="flex flex-col md:flex-row md:items-end md:justify-between gap-5">
        <div className="space-y-3 max-w-2xl">
          <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-brand-emerald/25 bg-brand-emerald/[0.08] text-[11px] font-semibold uppercase tracking-[0.18em] text-brand-mint">
            {kind === 'video' ? <Film className="w-3.5 h-3.5" /> : <ImageIcon className="w-3.5 h-3.5" />} Estúdio Creator Lab
          </span>
          <h1 className="text-4xl md:text-5xl font-bold text-white tracking-tight">{copy.title}</h1>
          <p className="text-gray-400 leading-relaxed">{copy.subtitle}</p>
        </div>
        <div className="flex items-center gap-3 px-4 py-3 rounded-2xl border border-white/[0.07] bg-black/30 self-start md:self-auto">
          <Coins className="w-4 h-4 text-brand-mint" />
          <div className="leading-tight">
            <p className="text-[10px] uppercase tracking-widest text-gray-500">Saldo</p>
            <p className="text-sm font-bold text-white tabular-nums">{account.credits} créditos</p>
          </div>
        </div>
      </header>

      {blocked && (
        <div className="flex items-start gap-3 p-4 rounded-2xl border border-red-500/30 bg-red-500/10 text-sm text-red-200">
          <ShieldAlert className="w-5 h-5 shrink-0" />
          Sua conta está impedida de gerar imagens e vídeos por violar os termos de uso. Fale com o suporte se acredita que houve um engano.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Mesa de direção */}
        <section aria-label="Configuração da geração"
          className="lg:col-span-5 order-2 lg:order-1 rounded-[28px] border border-white/[0.07] bg-gradient-to-b from-white/[0.035] to-white/[0.01] backdrop-blur-xl p-5 md:p-6 space-y-7">

          {/* Modo */}
          <div role="tablist" aria-label="Tipo de geração" className={`grid gap-1.5 p-1.5 rounded-2xl bg-black/40 border border-white/[0.05] ${modes.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
            {modes.map(m => (
              <button key={m.id} role="tab" type="button" aria-selected={mode === m.id} onClick={() => changeMode(m.id)}
                className={`px-2 py-2.5 rounded-xl text-xs font-bold transition-all ${mode === m.id
                  ? 'bg-gradient-to-b from-brand-emerald/30 to-brand-jade/30 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                  : 'text-gray-500 hover:text-white'}`}>
                {m.label}
              </button>
            ))}
          </div>
          <p className="-mt-4 text-[11px] text-gray-500">{modes.find(m => m.id === mode)?.description}</p>

          {/* 1. Prompt */}
          <div>
            <StepHeader n={1} title="Prompt" aside={
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={() => setShowImport(true)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-brand-mint bg-brand-emerald/10 border border-brand-emerald/25 hover:border-brand-emerald/60">
                  <FileDown className="w-3.5 h-3.5" /> Importar
                </button>
                <Link href={createHref}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-gray-300 bg-white/[0.04] border border-white/10 hover:text-white">
                  <Wand2 className="w-3.5 h-3.5" /> Criar com direção
                </Link>
              </div>
            } />
            {source && (
              <p className="mb-2 inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-brand-emerald/10 text-[10px] font-semibold text-brand-mint">
                <Sparkles className="w-3 h-3" /> Importado · {source.label}
              </p>
            )}
            <textarea value={prompt} onChange={e => { setPrompt(e.target.value); if (source) setSource({ ...source, label: `${source.label} (editado)` }); }}
              rows={7} maxLength={GEN_LIMITS.promptMax}
              placeholder={kind === 'video'
                ? 'Descreva a cena: o que acontece, a câmera, a luz e o som. Ou importe um prompt com direção completa.'
                : 'Descreva a imagem: sujeito, composição, luz e estilo. Ou importe um prompt com direção completa.'}
              className="w-full glass-input text-[13px] leading-relaxed font-mono resize-y" />
            <div className="flex items-center justify-between mt-1.5 text-[10px] text-gray-500">
              <span>{prompt.length ? `${prompt.length} / ${GEN_LIMITS.promptMax}` : 'Prompts em inglês costumam render melhor.'}</span>
              {prompt && <button type="button" onClick={() => navigator.clipboard?.writeText(prompt)} className="flex items-center gap-1 hover:text-white"><Copy className="w-3 h-3" /> Copiar</button>}
            </div>
            {negative && (
              <div className="mt-3">
                <p className="text-[10px] uppercase tracking-widest text-gray-500 mb-1">Evitar</p>
                <textarea value={negative} onChange={e => setNegative(e.target.value)} rows={2} maxLength={500} className="w-full glass-input text-[12px] font-mono" />
              </div>
            )}
          </div>

          {/* 2. Entradas */}
          {(slotDefs.length > 0 || mode === 'v2v') && (
            <div>
              <StepHeader n={2} title={mode === 'v2v' ? 'Vídeo de entrada' : mode === 'i2v' ? 'Frames' : mode === 'r2v' ? 'Referências' : mode === 'avatar' ? 'Foto e áudio' : 'Imagens'} />
              {mode === 'v2v' ? (
                <VideoSlot value={video} busy={busy === 'video'} onPick={pickVideo}
                  onClear={() => { if (video) URL.revokeObjectURL(video.preview); setVideo(null); }}
                  note={`MP4 ou MOV · ${GEN_LIMITS.videoMinSeconds} a ${GEN_LIMITS.videoMaxSeconds} s · até ${GEN_LIMITS.videoMaxBytes / 1024 / 1024} MB`} />
              ) : (
                <div className={`grid gap-3 ${visibleSlots.length > 6 ? 'grid-cols-4' : visibleSlots.length > 2 ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  {visibleSlots.map((d, i) => (
                    <ImageSlot key={i} label={d.label} required={d.required} value={slots[i]} busy={busy === i}
                      multiple={slotDefs.length > 1} onPick={f => pickImages(i, f)}
                      onClear={() => setSlots(prev => { const next = [...prev]; next[i] = null; return next; })} />
                  ))}
                </div>
              )}
              {mode === 'i2v' && slotDefs.length > 1 && <p className="text-[10px] text-gray-500 mt-2">Com o frame final, o modelo faz o caminho entre as duas imagens.</p>}
              {mode === 'i2v' && slotDefs.length > 2 && (
                <p className="text-[10px] text-gray-500 mt-1">
                  Até {slotDefs.length} frames nesta duração. Os intermediários entram em ordem entre o inicial e o final.
                  {model.refSyntax?.i2v ? ` Para citar no prompt: ${model.refSyntax.i2v}.` : ''}
                </p>
              )}
              {(mode === 'r2v' || mode === 'i2i') && slotDefs.length > 1 && (
                <p className="text-[10px] text-gray-500 mt-2">
                  {mode === 'i2i'
                    ? `Até ${slotDefs.length} imagens neste modelo. A primeira é a base; as outras entram como referência.`
                    : `Até ${slotDefs.length} imagens de personagem, produto ou cenário. ${model.refSyntax?.r2v
                      ? `Cite cada uma no prompt pela ordem: ${model.refSyntax.r2v}`
                      : 'Diga no prompt o papel de cada uma (ex.: "a mulher da imagem 1 segura o produto da imagem 2").'}`}
                </p>
              )}
              {mode === 'r2v' && (refSpec ? (
                <div className="mt-4">
                  <p className="text-[10px] uppercase tracking-widest text-gray-500 mb-2">Vídeos de referência <span className="normal-case tracking-normal text-gray-600">(opcional)</span></p>
                  <RefVideoList items={refVideos} max={refSpec.max} busy={busy === 'refVideo'} onPick={pickRefVideos} onRemove={removeRefVideo}
                    note={`MP4 ou MOV · ${refSpec.minSeconds} a ${refSpec.maxSeconds} s${refSpec.maxPixels ? ' · até 720p' : ''}${refSpec.maxBytes ? ` · até ${refSpec.maxBytes / 1024 / 1024} MB` : ''}`} />
                  <p className="text-[10px] text-gray-500 mt-2">
                    Movimento, câmera ou ação para o modelo seguir. Até {refSpec.max} vídeos, somando até {refSpec.maxTotalSeconds} s
                    {refSpec.maxCombinedSeconds ? ` (vídeos + duração do resultado até ${refSpec.maxCombinedSeconds} s)` : ''}.
                    {refSpec.syntax ? ` Cite no prompt pela ordem: ${refSpec.syntax}` : ' Diga no prompt o que cada vídeo mostra (ex.: "siga o movimento de câmera do vídeo 1").'}
                    {' '}Os segundos dos vídeos entram no preço.
                  </p>
                </div>
              ) : refVideos.length > 0 ? (
                <p className="mt-3 text-[10px] text-amber-300/90">
                  {model.name} não aceita vídeo de referência: {refVideos.length === 1 ? 'o vídeo enviado fica' : `os ${refVideos.length} vídeos enviados ficam`} de fora. Para usá-los, escolha {VIDEO_REF_MODELS}.
                </p>
              ) : (
                <p className="mt-3 text-[10px] text-gray-500">Quer usar vídeo de referência? Escolha {VIDEO_REF_MODELS}.</p>
              ))}
              {mode === 'avatar' && avatarSpec && (
                <div className="mt-4">
                  <p className="text-[10px] uppercase tracking-widest text-gray-500 mb-2">Áudio de fala <span className="normal-case tracking-normal text-gray-600">(obrigatório)</span></p>
                  <RefAudioList items={avatarAudio ? [avatarAudio] : []} max={1} busy={busy === 'avatarAudio'} onPick={pickAvatarAudio} tag="Fala"
                    accept="audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,.mp3,.wav,.m4a"
                    onRemove={() => { if (avatarAudio) URL.revokeObjectURL(avatarAudio.preview); setAvatarAudio(null); }}
                    note={`MP3, WAV ou M4A · até ${avatarSpec.maxSeconds / 60} min · até ${avatarSpec.maxBytes / 1024 / 1024} MB`} />
                  <p className="text-[10px] text-gray-500 mt-2">
                    A pessoa da foto fala este áudio, com a boca sincronizada. O vídeo dura o mesmo que o áudio e o preço é por segundo.
                    No prompt, descreva expressão, gestos e câmera (a fala vem do áudio). Dica: grave a locução em Gerar Áudio e baixe em MP3.
                  </p>
                </div>
              )}
              {mode === 'r2v' && (audioSpec ? (
                <div className="mt-4">
                  <p className="text-[10px] uppercase tracking-widest text-gray-500 mb-2">Áudios de referência <span className="normal-case tracking-normal text-gray-600">(opcional)</span></p>
                  <RefAudioList items={refAudios} max={audioSpec.max} busy={busy === 'refAudio'} onPick={pickRefAudios} onRemove={removeRefAudio}
                    note={`MP3 ou WAV · ${audioSpec.minSeconds} a ${audioSpec.maxSeconds} s · até ${audioSpec.maxBytes / 1024 / 1024} MB`} />
                  <p className="text-[10px] text-gray-500 mt-2">
                    Voz, música ou som para o vídeo seguir. Até {audioSpec.max} áudios, somando até {audioSpec.maxTotalSeconds} s.
                    {audioSpec.syntax ? ` Cite no prompt pela ordem: ${audioSpec.syntax}` : ''} Os áudios não mudam o preço.
                  </p>
                </div>
              ) : refAudios.length > 0 ? (
                <p className="mt-3 text-[10px] text-amber-300/90">
                  {model.name} não aceita áudio de referência: {refAudios.length === 1 ? 'o áudio enviado fica' : `os ${refAudios.length} áudios enviados ficam`} de fora. Para usá-los, escolha {AUDIO_REF_MODELS}.
                </p>
              ) : null)}
            </div>
          )}

          {/* 3. Modelo */}
          <div>
            <StepHeader n={slotDefs.length > 0 || mode === 'v2v' ? 3 : 2} title="Modelo" />
            <div className="space-y-2.5">
              {(showAllModels ? [] : featured).map(m => (
                <ModelCard key={m.id} model={m} active={m.id === model.id} credits={m.id === model.id ? price.credits : undefined}
                  onClick={() => setModelId(m.id)} />
              ))}
              {showAllModels && families.map(([family, list]) => (
                <div key={family} className="space-y-2.5">
                  <p className="pt-2 text-[10px] font-bold uppercase tracking-widest text-gray-500">{family}</p>
                  {list.map(m => (
                    <ModelCard key={m.id} model={m} active={m.id === model.id} credits={m.id === model.id ? price.credits : undefined}
                      onClick={() => setModelId(m.id)} />
                  ))}
                </div>
              ))}
              {available.length > featured.length && (
                <button type="button" onClick={() => setShowAllModels(v => !v)}
                  className="w-full py-3 rounded-2xl border border-dashed border-white/15 text-xs font-semibold text-gray-300 hover:border-brand-emerald/40 hover:text-white transition-colors">
                  {showAllModels ? 'Mostrar só os recomendados' : `Ver todos os ${available.length} modelos`}
                </button>
              )}
            </div>
          </div>

          {/* 4. Ajustes */}
          <div className="space-y-4">
            <StepHeader n={slotDefs.length > 0 || mode === 'v2v' ? 4 : 3} title="Ajustes" />
            {mode === 'avatar' && (
              <p className="text-[11px] text-gray-500">
                {model.name} gera em {model.id.endsWith('pro') ? '1080p' : '720p'}. A duração segue o áudio de fala
                {avatarAudio ? ` (${Math.ceil(avatarAudio.duration - 0.05)} s)` : ''}; não há outros ajustes neste modelo.
              </p>
            )}
            {modeOpts.aspects && !(mode === 'i2v' && !model.id.startsWith('veo')) && (
              <div>
                <p className="text-[11px] text-gray-500 mb-2">Proporção{mode === 'i2v' ? ' (o vídeo segue o frame inicial quando possível)' : ''}</p>
                <div className="flex flex-wrap gap-2">
                  {modeOpts.aspects.map(a => (
                    <Chip key={a.value} active={config.aspect === a.value} onClick={() => setConfig({ aspect: a.value })} hint={a.hint}>
                      <span className="flex flex-col items-center"><AspectGlyph aspect={a.value} active={config.aspect === a.value} />{a.label}</span>
                    </Chip>
                  ))}
                </div>
              </div>
            )}
            {model.durations && model.durations.length > 1 && (
              <div>
                <p className="text-[11px] text-gray-500 mb-2">Duração</p>
                <div className="flex flex-wrap gap-2">
                  {model.durations.map(d => <Chip key={d.value} active={config.duration === d.value} hint={hintWith(undefined, costIf({ duration: d.value }))} onClick={() => setConfig({ duration: d.value })}>{d.label}</Chip>)}
                </div>
              </div>
            )}
            {model.qualities && (
              <div>
                <p className="text-[11px] text-gray-500 mb-2">{model.qualityLabel || 'Qualidade'}</p>
                <div className="flex flex-wrap gap-2">
                  {model.qualities.map(q => <Chip key={q.value} active={config.quality === q.value} hint={hintWith(q.hint, costIf({ quality: q.value }))} onClick={() => setConfig({ quality: q.value })}>{q.label}</Chip>)}
                </div>
              </div>
            )}
            {modeOpts.resolutions && (
              <div>
                <p className="text-[11px] text-gray-500 mb-2">Resolução</p>
                <div className="flex flex-wrap gap-2">
                  {modeOpts.resolutions.map(r => <Chip key={r.value} active={config.resolution === r.value} hint={hintWith(r.hint, costIf({ resolution: r.value }))} onClick={() => setConfig({ resolution: r.value })}>{r.label}</Chip>)}
                </div>
              </div>
            )}
            {model.audioToggle && (
              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-black/30 border border-white/[0.06] cursor-pointer">
                <span>
                  <span className="block text-xs font-semibold text-white">Áudio gerado</span>
                  <span className="block text-[10px] text-gray-500">Ambiência e efeitos sincronizados · {costIf({ audio: true })} créditos com áudio, {costIf({ audio: false })} sem.</span>
                </span>
                <input type="checkbox" checked={!!config.audio} onChange={e => setConfig({ audio: e.target.checked })} className="accent-emerald-500 w-4 h-4" />
              </label>
            )}
            {model.nativeAudio && <p className="text-[10px] text-gray-500">Este modelo gera som e fala junto com a imagem.</p>}
          </div>

          {/* Resumo e ação */}
          <div className="lg:sticky lg:bottom-3 z-10 -mx-2 p-4 rounded-2xl border border-brand-emerald/25 bg-[#07100c]/95 backdrop-blur-xl shadow-[0_20px_60px_-20px_rgba(0,0,0,0.9)] space-y-3">
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-[10px] uppercase tracking-widest text-gray-500">Custo desta geração</p>
                <p className="text-2xl font-bold text-white tabular-nums">{price.credits} <span className="text-sm font-medium text-gray-400">créditos</span></p>
              </div>
              <p className={`text-[11px] text-right tabular-nums ${balanceAfter < 0 ? 'text-amber-300' : 'text-gray-500'}`}>
                {balanceAfter < 0 ? 'Saldo insuficiente' : `Saldo depois: ${balanceAfter}`}
              </p>
            </div>
            {error && (
              <p role="alert" className="flex items-start gap-2 text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl p-3">
                <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
              </p>
            )}
            <button type="button" onClick={() => generate()} disabled={submitting || blocked}
              className="w-full h-12 rounded-full bg-gradient-to-b from-[#34d399] to-[#10b981] text-black text-sm font-bold tracking-wide shadow-[inset_0_2px_4px_rgba(255,255,255,0.4),0_10px_30px_-8px_rgba(16,185,129,0.7)] hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-all">
              {submitting ? <><Loader2 className="w-4 h-4 animate-spin" /> Enviando…</> : <>{kind === 'video' ? <Clapperboard className="w-4 h-4" /> : <Sparkles className="w-4 h-4" />} {copy.cta}</>}
            </button>
            <p className="text-[10px] text-gray-500 text-center leading-relaxed">
              Falhou por erro técnico? Os créditos voltam sozinhos. Uso sujeito aos <a href="/termos-de-uso/geracao-ia" target="_blank" rel="noopener" className="text-brand-mint hover:underline">termos da geração</a>.
            </p>
          </div>
        </section>

        {/* Palco */}
        <section aria-label="Resultado" className="lg:col-span-7 order-1 lg:order-2 space-y-4 lg:sticky lg:top-2">
          {jobs.some(j => j.status === 'awaiting_confirmation' && j.id !== selected?.id) && (
            <button type="button" onClick={() => setSelectedId(jobs.find(j => j.status === 'awaiting_confirmation')!.id)}
              className="w-full flex items-center gap-2 px-4 py-2.5 rounded-xl border border-amber-300/30 bg-amber-300/10 text-left text-xs text-amber-100 hover:border-amber-300/60">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-300" /> Uma geração está esperando sua resposta para sair pelo provedor reserva. Toque para ver.
            </button>
          )}
          <Viewfinder kind={kind} job={selected} aspect={config.aspect} position={selected ? positions[selected.id] : null}
            onDownload={(url, job) => download(url, `creator-lab-${job.id}.${job.kind === 'video' ? 'mp4' : 'png'}`)}
            onFallback={answerFallback} />

          {selected && selected.status === 'completed' && (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => reuse(selected)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-gray-200 bg-white/[0.04] border border-white/10 hover:text-white hover:border-white/25">
                <Repeat2 className="w-3.5 h-3.5" /> Reusar prompt e ajustes
              </button>
              {kind === 'image' && selected.outputs?.[0]?.path && (
                <button type="button" onClick={() => animate(selected)}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-brand-mint bg-brand-emerald/10 border border-brand-emerald/30 hover:border-brand-emerald/70">
                  <Film className="w-3.5 h-3.5" /> Animar esta imagem
                </button>
              )}
              <button type="button" onClick={() => navigator.clipboard?.writeText(selected.prompt)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-gray-200 bg-white/[0.04] border border-white/10 hover:text-white hover:border-white/25">
                <Copy className="w-3.5 h-3.5" /> Copiar prompt
              </button>
            </div>
          )}

          {/* Rolo de filme: histórico */}
          {jobs.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <p className="text-[11px] uppercase tracking-[0.18em] text-gray-500 font-semibold">Suas gerações</p>
                <p className="text-[10px] text-gray-600">{jobs.length} {jobs.length === 1 ? 'item' : 'itens'}</p>
              </div>
              <div className="flex gap-2.5 overflow-x-auto pb-2 snap-x">
                {jobs.map(j => {
                  const out = j.status === 'completed' ? j.outputs?.[0] : null;
                  const isSel = selected?.id === j.id;
                  return (
                    <button key={j.id} type="button" onClick={() => setSelectedId(j.id)} title={`${STATUS_LABEL[j.status]} · ${j.modelName}`}
                      className={`relative shrink-0 snap-start w-20 aspect-[9/16] rounded-xl overflow-hidden border bg-black/50 transition-all ${isSel ? 'border-brand-emerald ring-2 ring-brand-emerald/30' : 'border-white/[0.08] hover:border-white/25'}`}>
                      {out && (out.type === 'video'
                        ? <video src={`${out.url}#t=0.5`} muted playsInline preload="metadata" className="w-full h-full object-cover" />
                        // eslint-disable-next-line @next/next/no-img-element
                        : <img src={out.url} alt="" className="w-full h-full object-cover" />)}
                      {!out && (
                        <span className="absolute inset-0 flex items-center justify-center">
                          {j.status === 'failed' || j.status === 'awaiting_confirmation' ? <AlertTriangle className="w-4 h-4 text-amber-300" /> : <Loader2 className="w-4 h-4 text-brand-mint animate-spin" />}
                        </span>
                      )}
                      <span className="absolute bottom-0 inset-x-0 px-1 py-0.5 bg-black/70 text-[8px] font-mono uppercase tracking-wider text-gray-300 truncate">
                        {j.active && j.status === 'queued' && positions[j.id] ? `fila ${positions[j.id]}` : STATUS_LABEL[j.status]}
                      </span>
                    </button>
                  );
                })}
              </div>
              {jobs.some(j => j.status === 'completed' && j.outputs?.some(o => !o.stored)) && (
                <p className="text-[10px] text-gray-500 mt-1">Alguns arquivos ficam disponíveis por 14 dias: baixe os que quiser guardar.</p>
              )}
            </div>
          )}
        </section>
      </div>

      {showTerms && (
        <TermsModal onClose={() => setShowTerms(false)} onAccepted={async () => {
          termsOk.current = true;
          setShowTerms(false);
          await refreshProfile();
          generate(true);
        }} />
      )}
      {showImport && user && (
        <PromptImport uid={user.uid} modes={IMPORTABLE[kind]} onPick={applySaved} onClose={() => setShowImport(false)} createHref={createHref} />
      )}
    </div>
  );
}


