import type { Response } from 'express';
import type { UserRole } from './types.ts';

interface StreamClient {
  id: string;
  userId: string;
  role: UserRole;
  res: Response;
}

const clients = new Map<string, StreamClient>();

let keepAliveTimer: NodeJS.Timeout | null = null;

function ensureKeepAlive(): void {
  if (keepAliveTimer) return;
  keepAliveTimer = setInterval(() => {
    for (const [id, client] of clients.entries()) {
      try {
        client.res.write(': keepalive\n\n');
      } catch {
        clients.delete(id);
      }
    }
    if (clients.size === 0 && keepAliveTimer) {
      clearInterval(keepAliveTimer);
      keepAliveTimer = null;
    }
  }, 25_000);
}

export function registerSseClient(userId: string, role: UserRole, res: Response): string {
  const id = `${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  clients.set(id, { id, userId, role, res });
  ensureKeepAlive();

  try {
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, connected_at: new Date().toISOString() })}\n\n`);
  } catch {
    clients.delete(id);
  }

  res.on('close', () => {
    clients.delete(id);
  });

  return id;
}

function writeEvent(client: StreamClient, event: string, payload: unknown): void {
  try {
    client.res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
  } catch {
    clients.delete(client.id);
  }
}

export function broadcastToAdmins(event: string, payload: unknown): void {
  for (const client of clients.values()) {
    if (client.role === 'admin') {
      writeEvent(client, event, payload);
    }
  }
}

export function broadcastToUsers(userIds: string[], event: string, payload: unknown): void {
  const allowed = new Set(userIds);
  for (const client of clients.values()) {
    if (allowed.has(client.userId)) {
      writeEvent(client, event, payload);
    }
  }
}

export function broadcastToUser(userId: string, event: string, payload: unknown): void {
  for (const client of clients.values()) {
    if (client.userId === userId) {
      writeEvent(client, event, payload);
    }
  }
}

export function getActiveClientCount(): number {
  return clients.size;
}
