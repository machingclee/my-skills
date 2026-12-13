import { useState } from 'react';
import { useMcpAppHost } from '../../shared/useMcpAppHost';

interface SampleItem {
  id: string;
  title: string;
  status: string;
  summary: string;
}

interface SampleCardPayload extends Record<string, unknown> {
  query?: string;
  items?: SampleItem[];
}

export function SampleCardApp() {
  const { app, error, data, capabilities } = useMcpAppHost<SampleCardPayload>('SampleCardApp');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<string | null>(null);

  if (error) {
    return (
      <div style={{ padding: 12, color: '#cf222e', fontFamily: 'var(--font-sans, system-ui)' }}>
        MCP App connection error: {error.message}
      </div>
    );
  }

  const items = data?.items ?? [];

  const handleCallAppTool = async (itemId: string) => {
    if (!app || !capabilities.canCallTools) return;
    setSelectedId(itemId);
    setActionStatus('Loading...');
    try {
      const res = await app.callServerTool({
        name: '{{SAMPLE_APP_ONLY_TOOL}}',
        arguments: { item_id: itemId },
      });
      const text = res.content
        ?.filter((c): c is { type: 'text'; text: string } => c.type === 'text')
        .map((c) => c.text)
        .join(' ');
      setActionStatus(text || 'Updated');
    } catch (err) {
      setActionStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const handleFollowUp = async (item: SampleItem) => {
    if (!app || !capabilities.canSendMessage) return;
    await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: `Tell me more about ${item.title} (${item.id}).` }],
    });
  };

  return (
    <div
      style={{
        fontFamily: 'var(--font-sans, system-ui, -apple-system, sans-serif)',
        background: 'var(--color-background-primary, #ffffff)',
        color: 'var(--color-text-primary, #1f2328)',
        padding: 12,
        borderRadius: 8,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
        <strong>{{SAMPLE_APP_TITLE}}{data?.query ? `: ${data.query}` : ''}</strong>
        <span style={{ fontSize: 12, color: 'var(--color-text-secondary, #57606a)' }}>
          {items.length} item(s)
        </span>
      </div>

      {items.length === 0 ? (
        <div style={{ fontSize: 13, color: 'var(--color-text-secondary, #57606a)' }}>
          Waiting for tool result...
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          {items.map((item) => (
            <div
              key={item.id}
              style={{
                background: 'var(--color-background-secondary, #f6f8fa)',
                border: '1px solid var(--color-border-primary, #d0d7de)',
                borderRadius: 8,
                padding: 10,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <strong>{item.title}</strong>
                <span style={{ fontSize: 12, color: 'var(--color-text-secondary, #57606a)' }}>
                  {item.status}
                </span>
              </div>
              <p style={{ margin: '6px 0 8px', fontSize: 13 }}>{item.summary}</p>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {capabilities.canCallTools && (
                  <button
                    type="button"
                    onClick={() => handleCallAppTool(item.id)}
                    style={{
                      padding: '4px 10px',
                      fontSize: 12,
                      borderRadius: 6,
                      border: '1px solid var(--color-border-primary, #d0d7de)',
                      background: 'var(--color-background-primary, #ffffff)',
                      color: 'var(--color-text-primary, #1f2328)',
                      cursor: 'pointer',
                    }}
                  >
                    Inspect Detail
                  </button>
                )}
                {capabilities.canSendMessage && (
                  <button
                    type="button"
                    onClick={() => handleFollowUp(item)}
                    style={{
                      padding: '4px 10px',
                      fontSize: 12,
                      borderRadius: 6,
                      border: '1px solid var(--color-border-primary, #d0d7de)',
                      background: 'var(--color-background-inverse, #1f2328)',
                      color: 'var(--color-text-inverse, #ffffff)',
                      cursor: 'pointer',
                    }}
                  >
                    Ask Follow-up
                  </button>
                )}
              </div>
              {selectedId === item.id && actionStatus && (
                <div style={{ marginTop: 6, fontSize: 12, color: 'var(--color-text-secondary, #57606a)' }}>
                  {actionStatus}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
