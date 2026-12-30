'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { track } from '@/lib/client/tracking';
import { TesteEstado } from '@/lib/teste';
import { Entrada, Rascunho } from './Entrada';
import { Ferramenta, Pedido } from './Ferramenta';
import { Resultado } from './Resultado';
import { Oferta } from './Oferta';
import { ErroTeste, buscaEstado, chama, escrevePrompt, marca } from './cliente';

const CONSULTA_MS = 4000;

/** Conduz a pessoa pelo teste. O servidor é quem sabe em que etapa ela está; a tela só acompanha. */
export function TesteApp({ temSessao, voltouDoPagamento }: { temSessao: boolean; voltouDoPagamento: boolean }) {
  // Quem chega do anúncio vê o formulário na hora; quem já tem sessão espera o estado do servidor.
  const [estado, setEstado] = useState<TesteEstado | null>(temSessao ? null : { etapa: 'formulario', agora: '' });
  const [desvio, setDesvio] = useState(0); // relógio do servidor menos o do aparelho
  const [escrita, setEscrita] = useState<string | null>(null);
  const [erro, setErro] = useState('');
  const [imagemNaTela, setImagemNaTela] = useState(false);
  const [rascunho, setRascunho] = useState<Rascunho | null>(null); // a ideia escrita antes do cadastro
  const concluiuAqui = useRef(false);
  const etapa = estado?.etapa;

  const aplica = useCallback((e: TesteEstado) => {
    setDesvio(Date.parse(e.agora) - Date.now());
    setEstado(e);
  }, []);

  const atualiza = useCallback(async () => {
    try { aplica(await buscaEstado()); setErro(''); return true; } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar o seu teste.');
      return false;
    }
  }, [aplica]);

  useEffect(() => {
    if (!temSessao) return;
    const t = setTimeout(atualiza, 0);
    return () => clearTimeout(t);
  }, [temSessao, atualiza]);

  // Visita da página: espera as tags carregarem; quem aceita os cookies depois também conta.
  useEffect(() => {
    const vista = () => track('ViewContent', { content_name: 'teste-gratis' });
    const t = setTimeout(vista, 800);
    const aceitou = (e: Event) => { if ((e as CustomEvent).detail === 'granted') setTimeout(vista, 0); };
    window.addEventListener('cl-consent', aceitou);
    return () => { clearTimeout(t); window.removeEventListener('cl-consent', aceitou); };
  }, []);

  // Enquanto a IA trabalha, cada consulta também faz a imagem andar no servidor.
  const esperando = escrita === null && (etapa === 'gerando' || etapa === 'escrevendo');
  useEffect(() => {
    if (!esperando) return;
    let vivo = true;
    let t: ReturnType<typeof setTimeout>;
    const volta = async () => { await atualiza(); if (vivo) t = setTimeout(volta, CONSULTA_MS); };
    t = setTimeout(volta, 1500);
    return () => { vivo = false; clearTimeout(t); };
  }, [esperando, atualiza]);

  useEffect(() => {
    if (etapa === 'gerando' || etapa === 'escrevendo') concluiuAqui.current = true;
    if (etapa === 'pronto' && concluiuAqui.current) {
      concluiuAqui.current = false;
      marca('TesteConcluido');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [etapa]);

  const cria = async (pedido: Pedido) => {
    setErro('');
    setEscrita('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    marca('TesteIniciado', { modo: pedido.modo });
    try {
      await escrevePrompt(pedido, setEscrita);
      await atualiza();
    } catch (e) {
      // Recusado antes de começar (campo, limite do dia): a pessoa continua no formulário da ideia.
      const falha = e instanceof ErroTeste ? e : null;
      const recusado = !!falha && [400, 422, 429, 503].includes(falha.status);
      if (!recusado) await atualiza();
      if (recusado || falha?.code === 'rede') setErro(falha!.message);
    } finally {
      setEscrita(null);
    }
  };

  const tentaImagem = async () => {
    setErro('');
    try { await chama('imagem', {}); } catch (e) { setErro((e as Error).message); }
    await atualiza();
  };

  if (!estado) {
    return (
      <main className="relative z-10 max-w-xl mx-auto px-5 py-52 text-center" aria-live="polite">
        {erro ? (
          <div className="space-y-4">
            <p className="text-red-300 text-sm flex items-center justify-center gap-2"><AlertCircle className="w-4 h-4" /> {erro}</p>
            <button onClick={atualiza} className="px-6 py-3 rounded-full bg-white/10 border border-white/15 text-white text-sm font-semibold hover:bg-white/15">Tentar de novo</button>
          </div>
        ) : <p className="text-gray-400 text-sm flex items-center justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Abrindo o seu teste...</p>}
      </main>
    );
  }

  if (estado.etapa === 'formulario') return <Entrada aoLiberar={atualiza} aoMudarRascunho={setRascunho} />;

  if (estado.etapa === 'pronto') {
    return (
      <>
        <Resultado estado={estado} aoMostrar={() => setImagemNaTela(true)} />
        <Oferta estado={estado} desvio={desvio} imagemNaTela={imagemNaTela} voltouDoPagamento={voltouDoPagamento} />
      </>
    );
  }

  return <Ferramenta estado={estado} rascunho={rascunho} escrita={escrita} erro={erro} aoCriar={cria} aoTentarImagem={tentaImagem} />;
}
