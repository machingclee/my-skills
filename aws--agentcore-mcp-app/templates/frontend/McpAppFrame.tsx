import { useEffect, useRef, useState } from 'react';
import {
  AppBridge,
  PostMessageTransport,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps/app-bridge';

export interface McpAppActivityPayload {
  messageId: string;
  toolCallId: string;
  resourceUri: string;
  serverId?: string;
  toolInput: Record<string, unknown>;
  result: {
    content?: Array<{ type: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
}

export interface McpAppFrameProps {
  activity: McpAppActivityPayload;
  agentBaseUrl: string;
  theme: 'light' | 'dark';
  /** Optional async/sync header provider (e.g. Cognito Bearer token for CUSTOM_JWT runtimes). */
  getAuthHeaders?: () => Promise<Record<string, string>> | Record<string, string>;
  onSendMessage?: (text: string) => void;
  onUpdateModelContext?: (text: string | null) => void;
}

function buildHostContext(theme: 'light' | 'dark'): McpUiHostContext {
  const isDark = theme === 'dark';
  return {
    theme,
    platform: 'web',
    displayMode: 'inline',
    styles: {
      variables: {
        '--color-background-primary': isDark ? '#0d1117' : '#ffffff',
        '--color-background-secondary': isDark ? '#161b22' : '#f6f8fa',
        '--color-background-inverse': isDark ? '#e6edf3' : '#1f2328',
        '--color-text-primary': isDark ? '#e6edf3' : '#1f2328',
        '--color-text-secondary': isDark ? '#8b949e' : '#57606a',
        '--color-text-inverse': isDark ? '#0d1117' : '#ffffff',
        '--color-border-primary': isDark ? '#30363d' : '#d0d7de',
        '--color-border-secondary': isDark ? '#21262d' : '#e5e7eb',
        '--font-sans': 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
      } as NonNullable<McpUiHostContext['styles']>['variables'],
    },
  };
}

export function McpAppFrame({
  activity,
  agentBaseUrl,
  theme,
  getAuthHeaders,
  onSendMessage,
  onUpdateModelContext,
}: McpAppFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const bridgeRef = useRef<AppBridge | null>(null);
  const [html, setHtml] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [height, setHeight] = useState<number>(260);

  // 1. Fetch the single-file HTML bundle from the AgentCore AG-UI runtime.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const headers = getAuthHeaders ? await getAuthHeaders() : {};
        const url = `${agentBaseUrl}/mcp-app/resource?uri=${encodeURIComponent(activity.resourceUri)}`;
        const res = await fetch(url, { headers });
        if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${activity.resourceUri}`);
        const doc = await res.text();
        if (!cancelled) setHtml(doc);
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [agentBaseUrl, activity.resourceUri, getAuthHeaders]);

  // 2. Push live host theme changes into the already-connected iframe.
  useEffect(() => {
    bridgeRef.current?.setHostContext(buildHostContext(theme));
  }, [theme]);

  // 3. Connect AppBridge over PostMessageTransport once the sandboxed iframe finishes loading.
  const handleIframeLoad = async () => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;

    const bridge = new AppBridge(
      null,
      { name: '{{FRONTEND_HOST_NAME}}', version: '1.0.0' },
      {
        serverTools: {},
        openLinks: {},
        ...(onSendMessage ? { message: {} } : {}),
        ...(onUpdateModelContext ? { updateModelContext: {} } : {}),
      },
      {
        hostContext: buildHostContext(theme),
      },
    );

    bridge.onsizechange = ({ height: nextHeight }) => {
      if (typeof nextHeight === 'number') {
        setHeight(Math.min(Math.max(nextHeight, 140), 800));
      }
    };

    bridge.oncalltool = async (params) => {
      const authHeaders = getAuthHeaders ? await getAuthHeaders() : {};
      const res = await fetch(`${agentBaseUrl}/mcp-app/tool-call`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          name: params.name,
          arguments: params.arguments ?? {},
        }),
      });
      if (!res.ok) {
        return {
          content: [{ type: 'text', text: `App tool call failed (${res.status})` }],
          isError: true,
        };
      }
      return res.json();
    };

    bridge.onopenlink = async ({ url }) => {
      if (url.startsWith('https://') || url.startsWith('http://')) {
        window.open(url, '_blank', 'noopener,noreferrer');
        return {};
      }
      return { isError: true };
    };

    if (onSendMessage) {
      bridge.onmessage = async ({ content }) => {
        const text = content
          .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
          .map((b) => b.text)
          .join('\n');
        if (text) onSendMessage(text);
        return {};
      };
    }

    if (onUpdateModelContext) {
      bridge.onupdatemodelcontext = async ({ content }) => {
        const blocks = content ?? [];
        const text = blocks
          .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
          .map((b) => b.text)
          .join('\n');
        onUpdateModelContext(text || null);
        return {};
      };
    }

    bridge.oninitialized = () => {
      bridge.sendToolInput({ arguments: activity.toolInput });
      bridge.sendToolResult(activity.result as never);
    };

    bridgeRef.current = bridge;
    const transport = new PostMessageTransport(win, win);
    await bridge.connect(transport);
  };

  if (error) {
    return (
      <div style={{ padding: 10, color: '#cf222e', fontSize: 12 }}>
        Failed to mount MCP App: {error}
      </div>
    );
  }

  if (!html) {
    return (
      <div style={{ padding: 10, fontSize: 12, opacity: 0.7 }}>
        Loading MCP App ({activity.resourceUri})...
      </div>
    );
  }

  return (
    <iframe
      ref={iframeRef}
      title={activity.resourceUri}
      srcDoc={html}
      onLoad={handleIframeLoad}
      sandbox="allow-scripts allow-forms"
      style={{
        width: '100%',
        height,
        border: '1px solid rgba(128,128,128,0.25)',
        borderRadius: 10,
        overflow: 'hidden',
        display: 'block',
      }}
    />
  );
}
