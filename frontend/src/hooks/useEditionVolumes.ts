import { useEffect, useState } from 'react';
import { editionsApi } from '../services/api';
import type { VolumeSummary } from '../types';
import { splitEditionVolumes } from '../utils/editionStats';

export function useEditionVolumes(editionId?: number) {
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{
    editionId: number;
    attempt: number;
    volumes?: VolumeSummary[];
    failed?: boolean;
  }>();

  useEffect(() => {
    if (editionId === undefined) return;
    const controller = new AbortController();
    void editionsApi.volumes(editionId, controller.signal).then(
      ({ data }) => {
        if (!controller.signal.aborted) {
          setResponse({ editionId, attempt, volumes: splitEditionVolumes(data ?? []).shelf });
        }
      },
      () => {
        if (!controller.signal.aborted) setResponse({ editionId, attempt, failed: true });
      },
    );
    return () => controller.abort();
  }, [editionId, attempt]);

  const current =
    response?.editionId === editionId && response?.attempt === attempt ? response : undefined;
  return { ...current, retry: () => setAttempt((n) => n + 1) };
}
