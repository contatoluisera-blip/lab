import { ConnectorShell } from '@/components/conector/ConnectorShell';

// Em teste: fora do menu, aberto pelo link. O servidor libera só as contas da equipe.
export default function ConectorLayout({ children }: { children: React.ReactNode }) {
  return <ConnectorShell>{children}</ConnectorShell>;
}
