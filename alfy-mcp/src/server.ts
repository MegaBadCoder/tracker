import { registerAgentWork } from './tools/agent-work.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AlfyRestClient } from './rest-client.js';
import { registerGoalTools } from './tools/goals.js';
import { registerTaskTools } from './tools/tasks.js';
import { registerQuestionTools } from './tools/questions.js';
import { registerProgressTools } from './tools/progress.js';
import { registerProjectTools } from './tools/projects.js';
import { registerGroupTools } from './tools/groups.js';
import { registerSprintTools } from './tools/sprints.js';
import { registerPlanningTools } from './tools/planning.js';

/**
 * Factory: creates and returns an McpServer instance with all tools registered.
 * The server is transport-agnostic — attach a transport via server.connect(transport).
 */
export function createServer(client: AlfyRestClient, agent = false): McpServer {
  const server = new McpServer(
    { name: 'alfy-mcp', version: '0.1.0' },
    { capabilities: { tools: {} } },
  );

  if (agent) {
    registerAgentWork(server, client);
    return server;
  }

  registerGoalTools(server, client);
  registerTaskTools(server, client);
  registerQuestionTools(server, client);
  registerProgressTools(server, client);
  registerProjectTools(server, client);
  registerSprintTools(server, client);
  registerGroupTools(server, client);
  registerPlanningTools(server, client);

  return server;
}
