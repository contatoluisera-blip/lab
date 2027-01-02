import { adminDb } from '@/lib/firebase/admin';
import type { ConnectorRequest } from '@/lib/conector';
import { StoredJob, dispatchQueue, refreshJob, shouldRecheck } from '@/lib/server/generation/queue';

const read = async (id: string): Promise<StoredJob | null> => {
  const snap = await adminDb.collection('gen_jobs').doc(id).get();
  return snap.exists ? ({ id, ...snap.data() } as StoredJob) : null;
};

/**
 * Situação atual das gerações. A tela de Gerar Imagem empurra a fila e confere o provedor enquanto está aberta;
 * aqui a consulta do Claude ou da tela do conector faz o mesmo papel.
 */
export async function currentJobs(ids: string[]): Promise<(StoredJob | null)[]> {
  const jobs = await Promise.all(ids.map(read));
  if (jobs.some(j => j?.status === 'queued')) await dispatchQueue(4).catch(() => {});
  return Promise.all(jobs.map(async job => {
    if (job?.status === 'queued') return read(job.id);
    if (!job || !shouldRecheck(job)) return job;
    await refreshJob(job.id).catch(() => {});
    return read(job.id);
  }));
}

/** Junta a cada pedido aprovado o que a geração dele já tem para mostrar. */
export async function withResults(requests: ConnectorRequest[]): Promise<ConnectorRequest[]> {
  const approved = requests.filter(r => r.status === 'approved' && r.jobId);
  const jobs = await currentJobs(approved.map(r => r.jobId!));
  const byId = new Map(jobs.filter((j): j is StoredJob => !!j).map(j => [j.id, j]));
  return requests.map(r => {
    const job = r.jobId ? byId.get(r.jobId) : undefined;
    if (!job) return r;
    return { ...r, result: { status: job.status, error: job.error || null, outputs: (job.outputs || []).map(o => ({ url: o.url, type: o.type })) } };
  });
}
