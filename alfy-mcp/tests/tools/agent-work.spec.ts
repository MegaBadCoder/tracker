import { it, expect, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { randomUUID } from 'node:crypto';
import type { AlfyRestClient } from '../../src/rest-client.js';
import { createServer } from '../../src/server.js';

it('ограничивает каталог агента и передаёт пакет с ревизией без подмены участника', async () => {
  const rest = { get: vi.fn().mockResolvedValue({ projects: [] }), post: vi.fn().mockResolvedValue({ status: 'pending' }) };
  const server = createServer(rest as unknown as AlfyRestClient, true);
  const client = new Client({ name: 'agent', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  try {
    expect((await client.listTools()).tools.map(t => t.name)).toEqual(['get_agent_work', 'submit_agent_actions']);
    const projectId = randomUUID();
    await client.callTool({ name: 'get_agent_work', arguments: { projectId } });
    expect(rest.get).toHaveBeenCalledWith('/agent-work', { projectId });
    const packet = { revision: 3, requestId: randomUUID(), reason: 'План', actions: [{ type: 'create', title: 'Аудит' }] };
    const send = (data: Record<string, unknown>) => client.callTool({ name: 'submit_agent_actions', arguments: { projectId, ...packet, ...data } });
    expect((await send({ agentId: randomUUID() })).isError).toBe(true);
    expect((await send({ actions: [{ type: 'delete', taskId: randomUUID() }] })).isError).toBe(true);
    expect((await send({})).isError).not.toBe(true);
    expect(rest.post).toHaveBeenCalledTimes(1);
    expect(rest.post).toHaveBeenCalledWith('/agent-work/' + projectId, packet);
  } finally {
    await Promise.all([server.close(), client.close()]);
  }
});
