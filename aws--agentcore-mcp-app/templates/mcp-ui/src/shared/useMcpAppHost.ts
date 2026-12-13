import { useState } from 'react';
import {
  useApp,
  useHostFonts,
  useHostStyleVariables,
} from '@modelcontextprotocol/ext-apps/react';
import type { McpUiHostContext } from '@modelcontextprotocol/ext-apps';

/**
 * Shared React hook for every MCP App component in `mcp-ui/src/apps/*`.
 *
 * - Connects to the SEP-1865 host via `useApp()` (works identically in Coding Agents
 *   and custom React AG-UI frontends using `AppBridge`).
 * - Applies live light/dark host CSS variables (`useHostStyleVariables`) and fonts
 *   (`useHostFonts`) whenever the host theme changes.
 * - Captures incoming `toolInput` and `structuredContent` from `ontoolinput` / `ontoolresult`.
 * - Exposes capability flags (`canCallTools`, `canSendMessage`, `canOpenLinks`, `canUpdateContext`).
 */
export function useMcpAppHost<TResult extends Record<string, unknown>>(appName: string) {
  const [toolInput, setToolInput] = useState<Record<string, unknown>>({});
  const [data, setData] = useState<TResult | null>(null);
  const [hostContext, setHostContext] = useState<McpUiHostContext | undefined>();

  const { app, isConnected, error } = useApp({
    appInfo: { name: appName, version: '1.0.0' },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolinput = (params) => {
        setToolInput((params.arguments as Record<string, unknown>) ?? {});
      };
      createdApp.ontoolresult = (result) => {
        if (result.structuredContent && typeof result.structuredContent === 'object') {
          setData(result.structuredContent as TResult);
        }
      };
      createdApp.onhostcontextchanged = (next) => {
        setHostContext((prev) => ({ ...prev, ...next }));
      };
    },
  });

  useHostStyleVariables(app, hostContext);
  useHostFonts(app, hostContext);

  const hostCaps = app?.getHostCapabilities();

  return {
    app,
    isConnected,
    error,
    toolInput,
    data,
    hostContext,
    capabilities: {
      canCallTools: Boolean(hostCaps?.serverTools),
      canSendMessage: Boolean(hostCaps?.message),
      canOpenLinks: Boolean(hostCaps?.openLinks),
      canUpdateContext: Boolean(hostCaps?.updateModelContext),
    },
  };
}
