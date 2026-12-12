import * as admin from 'firebase-admin';
import { NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase/admin';
import { HttpError, requireUser } from '@/lib/server/auth';
import { errorResponse } from '@/lib/server/tool';
import type { ChatMessage, ChatThread } from '@/lib/chat';

async function ownThread(id: string, uid: string) {
  if (!/^[A-Za-z0-9-]{10,64}$/.test(id)) throw new HttpError(400, 'bad_thread', 'Conversa inválida.');
  const ref = adminDb.collection('chat_threads').doc(id) as admin.firestore.DocumentReference;
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.userId !== uid) throw new HttpError(404, 'thread_not_found', 'Conversa não encontrada.');
  return { ref, data: snap.data()! };
}

/**
 * Chat com IA — conversas da pessoa.
 * GET sem `id`: lista as 50 mais recentes. GET com `id`: as mensagens daquela conversa.
 */
export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    const id = new URL(req.url).searchParams.get('id');
    if (!id) {
      const snap = await adminDb.collection('chat_threads').where('userId', '==', user.uid).get();
      const threads: ChatThread[] = snap.docs
        .map((d: admin.firestore.QueryDocumentSnapshot) => {
          const t = d.data();
          return { id: d.id, title: t.title || 'Conversa', modelId: t.modelId, messageCount: t.messageCount || 0, createdAt: t.createdAt, updatedAt: t.updatedAt };
        })
        .sort((a: ChatThread, b: ChatThread) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
        .slice(0, 50);
      return NextResponse.json({ success: true, threads });
    }
    const { ref } = await ownThread(id, user.uid);
    const msgs = await ref.collection('messages').orderBy('createdAt', 'asc').limit(400).get();
    const messages: ChatMessage[] = msgs.docs.map((d: admin.firestore.QueryDocumentSnapshot) => {
      const m = d.data();
      return { id: d.id, role: m.role, content: m.content, createdAt: m.createdAt, modelId: m.modelId, effort: m.effort, webSearch: m.webSearch, credits: m.credits };
    });
    return NextResponse.json({ success: true, messages });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Apaga uma conversa e as mensagens dela. */
export async function DELETE(req: Request) {
  try {
    const user = await requireUser(req);
    const id = new URL(req.url).searchParams.get('id') || '';
    const { ref } = await ownThread(id, user.uid);
    await adminDb.recursiveDelete(ref);
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
