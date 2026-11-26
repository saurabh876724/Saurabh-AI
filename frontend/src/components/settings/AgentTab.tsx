import { useEffect, useState } from 'react';
import { Bot, FolderLock, RefreshCw, ShieldAlert, Terminal, Wrench } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { Badge, Button, EmptyState, Notice, Toggle } from '../ui/Primitives';

const STATUS_TONE = {
  complete: 'success',
  approved: 'accent',
  running: 'warning',
  pending: 'warning',
  denied: 'danger',
  error: 'danger',
  cancelled: 'neutral',
} as const;

export function AgentTab() {
  const tools = useAppStore((state) => state.tools);
  const logs = useAppStore((state) => state.toolLogs);
  const refreshTools = useAppStore((state) => state.refreshTools);
  const refreshLogs = useAppStore((state) => state.refreshLogs);
  const providers = useAppStore((state) => state.providers);
  const refreshProviders = useAppStore((state) => state.refreshProviders);
  const toast = useAppStore((state) => state.toast);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    void refreshTools();
    void refreshLogs();
    void refreshProviders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setFlag = async (patch: { agent_allow_python?: boolean; agent_allow_browser?: boolean }) => {
    setSaving(true);
    try {
      await api.saveProviders(patch);
      await refreshProviders();
      await refreshTools();
      toast('Agent permissions updated.', 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not update permissions.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Notice tone="info">
        Turn on Agent in the composer to let a model plan and use tools. File access is confined to the
        workspace below, and every sensitive action waits for your explicit approval.
      </Notice>

      <section className="rounded-md border border-line bg-panel p-3.5">
        <div className="flex items-start gap-2.5">
          <FolderLock size={16} className="mt-0.5 shrink-0 text-accent" />
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-ink">Approved workspace</p>
            <p className="mt-0.5 break-all font-mono text-[11.5px] text-faint">
              {providers?.agent.workspace ?? '—'}
            </p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-faint">
              File tools cannot read or write outside this folder. Change it with AGENT_WORKSPACE in the
              local .env file.
            </p>
          </div>
        </div>
      </section>

      <section className="divide-y divide-line rounded-md border border-line bg-panel">
        <div className="flex items-start gap-4 p-3.5">
          <Terminal size={16} className="mt-0.5 shrink-0 text-warning" />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-ink">Allow Python execution</p>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-faint">
              Runs model-written Python in a subprocess with a timeout. Still asks for approval each time.
              Only enable this if you accept the risk of running generated code.
            </p>
          </div>
          <Toggle
            checked={providers?.agent.allow_python ?? false}
            disabled={saving}
            onChange={(value) => void setFlag({ agent_allow_python: value })}
            label="Allow Python execution"
          />
        </div>
        <div className="flex items-start gap-4 p-3.5">
          <ShieldAlert size={16} className="mt-0.5 shrink-0 text-warning" />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-ink">Allow browser automation</p>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-faint">
              Visits pages with Playwright. Requires AGENT_ALLOW_BROWSER and a Playwright install.
            </p>
          </div>
          <Toggle
            checked={providers?.agent.allow_browser ?? false}
            disabled={saving}
            onChange={(value) => void setFlag({ agent_allow_browser: value })}
            label="Allow browser automation"
          />
        </div>
      </section>

      <section>
        <h3 className="text-[13px] font-semibold text-ink">Available tools</h3>
        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {tools.map((tool) => (
            <div key={tool.name} className="rounded-md border border-line bg-panel p-3">
              <div className="flex items-center gap-2">
                <Wrench size={13} className="text-accent" />
                <span className="font-mono text-[12px] font-medium text-ink">{tool.name}</span>
                {tool.requires_permission ? (
                  <Badge tone="warning" className="ml-auto">
                    approval
                  </Badge>
                ) : (
                  <Badge tone="neutral" className="ml-auto">
                    automatic
                  </Badge>
                )}
              </div>
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-faint">{tool.description}</p>
              {tool.disabled_reason ? (
                <p className="mt-1.5 text-[11px] leading-relaxed text-warning">{tool.disabled_reason}</p>
              ) : null}
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="flex items-center gap-2">
          <h3 className="text-[13px] font-semibold text-ink">Execution log</h3>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => void refreshLogs()}>
            <RefreshCw size={13} /> Refresh
          </Button>
        </div>
        {logs.length === 0 ? (
          <EmptyState
            icon={<Bot size={18} />}
            title="No tool runs yet"
            body="Every tool call, its arguments, the approval decision and the result are recorded here."
          />
        ) : (
          <div className="mt-2.5 space-y-1.5">
            {logs.map((log) => (
              <div key={log.id} className="rounded-md border border-line bg-panel">
                <button
                  type="button"
                  onClick={() => setExpanded(expanded === log.id ? null : log.id)}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left"
                >
                  <span className="font-mono text-[12px] font-medium text-ink">{log.tool}</span>
                  <Badge tone={STATUS_TONE[log.status]}>{log.status}</Badge>
                  <span className="ml-auto text-[10.5px] text-faint">
                    {formatDateTime(log.created_at)}
                  </span>
                </button>
                {expanded === log.id ? (
                  <div className="space-y-2 border-t border-line px-3 py-2.5">
                    <div>
                      <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">
                        Arguments
                      </p>
                      <pre className="mt-1 overflow-auto rounded-xs border border-line bg-code px-2 py-1.5 font-mono text-[11px] text-muted">
                        {log.arguments}
                      </pre>
                    </div>
                    {log.result || log.error ? (
                      <div>
                        <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">
                          {log.error ? 'Error' : 'Result'}
                        </p>
                        <pre
                          className={`mt-1 max-h-52 overflow-auto rounded-xs border border-line bg-code px-2 py-1.5 font-mono text-[11px] ${
                            log.error ? 'text-danger' : 'text-muted'
                          }`}
                        >
                          {log.error ?? log.result}
                        </pre>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}