/**
 * Reference SSE branch to merge into an existing AG-UI SSE consumer (e.g. `agentStream.ts`).
 *
 * 1. Add `{ kind: 'mcp_app'; activity: McpAppActivityPayload }` to your stream event union.
 * 2. Inside your `data: ` JSON event loop, add this `if` branch alongside `TOOL_CALL_START`
 *    and `TEXT_MESSAGE_CONTENT`.
 * 3. In your chat UI component, store incoming `activity` objects on the assistant message
 *    and render `<McpAppFrame activity={activity} ... />` inline.
 */

import type { McpAppActivityPayload } from './McpAppFrame';

export function tryExtractMcpAppEvent(
  event: Record<string, unknown>,
): McpAppActivityPayload | null {
  const type = String(event.type ?? '');
  if (type !== 'ACTIVITY_SNAPSHOT' || event.activityType !== 'mcp-apps' || !event.content) {
    return null;
  }

  const c = event.content as Record<string, unknown>;
  return {
    messageId: String(event.messageId ?? event.message_id ?? crypto.randomUUID()),
    toolCallId: String(c.toolCallId ?? ''),
    resourceUri: String(c.resourceUri ?? ''),
    serverId: typeof c.serverId === 'string' ? c.serverId : undefined,
    toolInput: (c.toolInput as Record<string, unknown>) ?? {},
    result: (c.result as McpAppActivityPayload['result']) ?? {},
  };
}
