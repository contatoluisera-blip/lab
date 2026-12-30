import React from 'react';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { testeAtivo } from '@/lib/server/teste/sessao';
import { TesteApp } from './TesteApp';
import { anton, manuscrita } from './fontes';

// Teste grátis, destino dos anúncios: formulário → prompt + imagem → condição de 10 minutos → conta e pagamento.
// Ambiente paralelo ao app (docs/plano-campanhas-e-teste-gratis.md). A página promete só o teste: a condição
// aparece depois do resultado, e a aula em vídeo não entra neste caminho. Liga e desliga por TESTE_ATIVO.

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Teste grátis · Creator Lab',
  description: 'Escreva uma ideia ou envie um desenho. A Creator Lab cria o prompt e gera a imagem para você, de graça.',
  robots: { index: false, follow: false },
};

export default async function TestePage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const temSessao = (await cookies()).has('cl_teste');
  const voltouDoPagamento = (await searchParams).pagamento === 'cancelado';

  return (
    <div className={`${anton.variable} ${manuscrita.variable} relative min-h-screen bg-transparent overflow-x-clip selection:bg-brand-emerald/30`}>
      {/* No celular o aviso de cookies sobe, para não cobrir o campo da ideia. */}
      <style>{`@media (max-width: 767px) { .cl-aviso-cookies { top: 1rem; bottom: auto; } }`}</style>
      <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden">
        <div className="absolute top-[-10%] left-[-10%] w-[45%] h-[45%] bg-brand-jade/15 blur-[150px] rounded-full mix-blend-screen" />
        <div className="absolute top-[30%] right-[-10%] w-[35%] h-[50%] bg-brand-emerald/[0.07] blur-[120px] rounded-full mix-blend-screen" />
      </div>

      <header className="absolute inset-x-0 top-0 z-20 max-w-7xl mx-auto px-5 md:px-10 pt-4 pointer-events-none">
        {/* O arquivo tem margem transparente em cima e embaixo: o recorte tira essa sobra. */}
        <Image src="/logo-text.png" alt="Creator Lab" width={256} height={256} priority className="-ml-3 md:-ml-4 w-32 h-16 md:w-40 md:h-20 object-cover" />
      </header>

      {testeAtivo() ? <TesteApp temSessao={temSessao} voltouDoPagamento={voltouDoPagamento} /> : (
        <main className="relative z-10 max-w-xl mx-auto px-5 py-44 text-center space-y-5">
          <h1 className="text-3xl md:text-4xl font-extrabold text-white tracking-tight text-balance">O teste grátis está fechado no momento</h1>
          <p className="text-gray-400 leading-relaxed">Você ainda pode conhecer os planos e começar a criar na Creator Lab hoje.</p>
          <Link href="/#planos" className="inline-flex items-center gap-2 px-8 py-4 rounded-full bg-gradient-to-b from-brand-mint to-brand-neon text-[#03140d] font-bold hover:brightness-110 transition">
            Ver os planos <ArrowRight className="w-4 h-4" />
          </Link>
        </main>
      )}

      <footer className="relative z-10 max-w-6xl mx-auto px-5 md:px-6 pt-10 pb-28 md:pb-10 flex flex-wrap justify-center gap-x-6 gap-y-2 text-xs text-gray-500">
        <Link href="/termos-de-uso" target="_blank" className="hover:text-white">Termos de uso</Link>
        <Link href="/politica-de-privacidade" target="_blank" className="hover:text-white">Política de privacidade</Link>
      </footer>
    </div>
  );
}
