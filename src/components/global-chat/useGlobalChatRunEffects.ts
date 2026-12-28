import React from 'react';
import { useEffect } from 'react';
import { apiFetch, readJsonResponse } from '../../utils/http';
import type { StructuredBusMessage, RunTelemetrySnapshot, GlobalChatRun } from '../../types';
import type { PlanContextBinding } from '../../utils/autonomousPlanState';

export interface GlobalChatRunEffectsDeps {
  abortRef: React.RefObject<AbortController | null>;
  activeSessionIdRef: React.RefObject<string>;
  currentPlanContextRef: React.RefObject<PlanContextBinding>;
  userCancelledRef: React.RefObject<boolean>;
  activeRunIdRef: React.RefObject<string>;
  lastEventIdRef: React.RefObject<number>;
  setActiveRunId: React.Dispatch<React.SetStateAction<string>>;
  setRunning: React.Dispatch<React.SetStateAction<boolean>>;
  setPaused: React.Dispatch<React.SetStateAction<boolean>>;
  onBusyChange: (busy: boolean) => void;
  onStatusMessage: (msg: string) => void;
  consumeGlobalRunStream: (initialRes: Response, controller: AbortController) => Promise<{ contextOverflowTriggered: boolean; }>;
  onRefreshSessions: () => Promise<void>;
  onRefreshTasks: () => Promise<void>;
  refreshUsageSnapshot: () => Promise<void>;
  inlinePreviewNonceRef: React.RefObject<string>;
  setInlinePreviewRuntimeErrors: React.Dispatch<React.SetStateAction<{ id: string; kind: "error" | "warn"; message: string; detail?: string | undefined; }[]>>;
  displayedRunId: string;
  running: boolean;
  setBusMessages: React.Dispatch<React.SetStateAction<StructuredBusMessage[]>>;
  liveTelemetry: RunTelemetrySnapshot | null;
  displayedHistoryRun: GlobalChatRun | null;
  setFetchedHistoryTelemetry: React.Dispatch<React.SetStateAction<RunTelemetrySnapshot | null>>;
}

export function useGlobalChatRunEffects(deps: GlobalChatRunEffectsDeps) {
  const { abortRef, activeSessionIdRef, currentPlanContextRef, userCancelledRef, activeRunIdRef, lastEventIdRef, setActiveRunId, setRunning, setPaused, onBusyChange, onStatusMessage, consumeGlobalRunStream, onRefreshSessions, onRefreshTasks, refreshUsageSnapshot, inlinePreviewNonceRef, setInlinePreviewRuntimeErrors, displayedRunId, running, setBusMessages, liveTelemetry, displayedHistoryRun, setFetchedHistoryTelemetry } = deps;
  useEffect(() => {
    let cancelled = false;
    let attachedController: AbortController | null = null;

    const attachActiveRun = async () => {
      if (abortRef.current) return;
      try {
        const res = await apiFetch('/api/global-chat/active-runs');
        if (!res.ok || cancelled || abortRef.current) return;
        const data = (await res.json()) as {
          runs?: Array<{
            runId: string;
            sessionId?: string;
            projectId?: string;
            lastEventId: number;
            createdAt: number;
          }>;
        };
        const currentSessId = activeSessionIdRef.current;
        const currentProjId = currentPlanContextRef.current.projectId || '';
        // Strict reattach: require exact sessionId match (no wildcard fallback across sessions/projects)
        const latest = currentSessId
          ? (data.runs || [])
              .filter(
                (r) =>
                  r.sessionId === currentSessId &&
                  (!r.projectId || !currentProjId || r.projectId === currentProjId)
              )
              .sort((a, b) => b.createdAt - a.createdAt)[0]
          : undefined;
        if (!latest?.runId || cancelled || abortRef.current) return;

        attachedController = new AbortController();
        abortRef.current = attachedController;
        userCancelledRef.current = false;
        activeRunIdRef.current = latest.runId;
        lastEventIdRef.current = 0;
        setActiveRunId(latest.runId);
        setRunning(true);
        setPaused(false);
        onBusyChange(true);
        onStatusMessage(`Reconectado a ejecución activa (${latest.runId})...`);

        const evRes = await apiFetch(
          `/api/global-chat/runs/${encodeURIComponent(latest.runId)}/events?afterId=0`,
          { signal: attachedController.signal }
        );
        if (!evRes.ok) return;
        await consumeGlobalRunStream(evRes, attachedController);
        await Promise.all([
          onRefreshSessions(),
          onRefreshTasks(),
          refreshUsageSnapshot(),
        ]);
      } catch {
        // ignore non-blocking reconnect failure
      } finally {
        if (attachedController && abortRef.current === attachedController) {
          abortRef.current = null;
          if (!cancelled) {
            setRunning(false);
            onBusyChange(false);
          }
        }
      }
    };

    attachActiveRun();

    return () => {
      cancelled = true;
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
    };
    // Reattach automatically only when GlobalChatTab mounts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== 'null' && ev.origin !== window.location.origin) return;
      const data = ev.data as {
        type?: string;
        nonce?: string;
        kind?: 'error' | 'warn';
        message?: string;
        detail?: string;
      };
      if (!data || data.type !== 'minato-preview-event') return;
      if (
        !inlinePreviewNonceRef.current ||
        data.nonce !== inlinePreviewNonceRef.current
      ) {
        return;
      }
      const msgText = String(data.message || 'Error en vista previa');
      if (
        data.kind === 'warn' &&
        (/cdn\.tailwindcss\.com\s+should\s+not\s+be\s+used\s+in\s+production/i.test(
          msgText
        ) ||
          /React\s+Router\s+Future\s+Flag\s+Warning/i.test(msgText))
      ) {
        return;
      }
      setInlinePreviewRuntimeErrors((prev) => [
        {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          kind: data.kind === 'warn' ? 'warn' : 'error',
          message: msgText,
          detail: data.detail,
        },
        ...prev.slice(0, 20),
      ]);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    if (!displayedRunId || running) return;
    apiFetch(`/api/global-chat/runs/${encodeURIComponent(displayedRunId)}/bus`)
      .then(async (res) => {
        if (!res.ok) return;
        const data = await readJsonResponse<{ messages?: StructuredBusMessage[] }>(
          res,
          ''
        );
        setBusMessages(data.messages || []);
      })
      .catch(() => {});
    if (!liveTelemetry && !displayedHistoryRun?.telemetry) {
      apiFetch(
        `/api/global-chat/runs/${encodeURIComponent(displayedRunId)}/telemetry`
      )
        .then(async (res) => {
          if (!res.ok) {
            setFetchedHistoryTelemetry(null);
            return;
          }
          const data = await readJsonResponse<{ telemetry?: RunTelemetrySnapshot }>(
            res,
            ''
          );
          setFetchedHistoryTelemetry(data.telemetry || null);
        })
        .catch(() => {
          setFetchedHistoryTelemetry(null);
        });
    } else {
      setFetchedHistoryTelemetry(null);
    }
  }, [displayedRunId, running, liveTelemetry, displayedHistoryRun?.telemetry]);

}
