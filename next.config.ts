import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  typescript: {
    // Mantido por enquanto; religar quando a tipagem das telas antigas for revisada.
    ignoreBuildErrors: true,
  },
  // Telas do conector em que um clique libera acesso ou gasta crédito: outro site não pode abri-las por baixo de uma página falsa.
  async headers() {
    const noFrame = [
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
    ];
    return [
      { source: '/conectar/:path*', headers: [...noFrame, { key: 'Referrer-Policy', value: 'no-referrer' }] },
      { source: '/dashboard/conector/:path*', headers: noFrame },
    ];
  },
};

export default nextConfig;
