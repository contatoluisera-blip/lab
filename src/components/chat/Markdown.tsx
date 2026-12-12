'use client';

import React from 'react';

/**
 * Markdown leve para as respostas do chat: títulos, listas, negrito, itálico, código e links.
 * Monta elementos React (nunca HTML cru), então o texto da IA não injeta nada na página.
 */

function inline(text: string, key: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(\[[^\]]+\]\((https?:\/\/[^)\s]+)\))|(https?:\/\/[^\s)]+)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[1]) out.push(<code key={k} className="px-1.5 py-0.5 rounded bg-white/10 text-brand-mint text-[0.85em]">{m[1].slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k} className="font-semibold text-white">{m[2].slice(2, -2)}</strong>);
    else if (m[3]) out.push(<em key={k}>{m[3].slice(1, -1)}</em>);
    else if (m[4]) {
      const label = m[4].slice(1, m[4].indexOf(']'));
      out.push(<a key={k} href={m[5]} target="_blank" rel="noopener noreferrer" className="text-brand-mint underline underline-offset-2">{label}</a>);
    } else if (m[6]) out.push(<a key={k} href={m[6]} target="_blank" rel="noopener noreferrer" className="text-brand-mint underline underline-offset-2 break-all">{m[6]}</a>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let b = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = `b${b++}`;
    // Bloco de código
    if (line.trim().startsWith('```')) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) code.push(lines[i++]);
      i++;
      blocks.push(<pre key={key} className="my-3 p-3 rounded-xl bg-black/50 border border-white/10 overflow-x-auto text-xs text-gray-200"><code>{code.join('\n')}</code></pre>);
      continue;
    }
    // Título
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      const size = h[1].length <= 2 ? 'text-base' : 'text-sm';
      blocks.push(<p key={key} className={`${size} font-bold text-white mt-4 mb-1`}>{inline(h[2], key)}</p>);
      i++;
      continue;
    }
    // Listas
    if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*•]|\d+[.)])\s+/, ''));
        i++;
      }
      const Tag = ordered ? 'ol' : 'ul';
      blocks.push(
        <Tag key={key} className={`my-2 pl-5 space-y-1 ${ordered ? 'list-decimal' : 'list-disc'} marker:text-brand-emerald/70`}>
          {items.map((it, j) => <li key={j}>{inline(it, `${key}-${j}`)}</li>)}
        </Tag>
      );
      continue;
    }
    // Linha horizontal
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      blocks.push(<hr key={key} className="my-4 border-white/10" />);
      i++;
      continue;
    }
    if (!line.trim()) { i++; continue; }
    // Parágrafo: junta linhas seguidas
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4})\s|^\s*([-*•]|\d+[.)])\s+|^\s*```/.test(lines[i])) para.push(lines[i++]);
    blocks.push(<p key={key} className="my-2 whitespace-pre-wrap">{inline(para.join('\n'), key)}</p>);
  }
  return <div className="text-sm leading-relaxed text-gray-200">{blocks}</div>;
}
