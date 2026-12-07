import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ProjectionSettings } from '@shared/schema';
import { projectionApi } from '@/lib/tauri-api';
import { createLatestRunner } from '@/utils/latest-runner';

/**
 * Saves projection parameters (the dialog and the desktop's sliders). Parameters are not money or
 * asset state, so no snapshot (AGENTS.md rule 7 covers writes that change those); `onSuccess`
 * waits for the refetch, so `mutateAsync` resolves once the page shows the saved values.
 */
export function useSaveProjectionSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (settings: ProjectionSettings[]) => projectionApi.saveSettings(settings),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['projection-settings'] }),
        queryClient.invalidateQueries({ queryKey: ['projection'] }),
      ]),
  });
}

export interface SliderSave {
  /** Every unsaved row (one per class), so a later save carries the earlier ones too. */
  rows: ProjectionSettings[];
  /** The draft's generation when the slider was released. */
  generation: number;
}

/**
 * Saves the sliders' draft on release (spec 2026-12-06 F). Saves run one at a time and a newer
 * release replaces one that waits, so an older value never lands after a newer one. After unmount
 * a save in flight and the waiting one still run (no release is lost); only the success callback stops (a failure is still reported, without state updates).
 */
export function useProjectionSliderSave(handlers: {
  onSaved: (save: SliderSave) => void;
  /** `mounted` is false after unmount: tell the person, skip the state updates. */
  onFailed: (save: SliderSave, error: unknown, mounted: boolean) => void;
}): (save: SliderSave) => void {
  const { mutateAsync } = useSaveProjectionSettings();
  const latest = useRef({ mutateAsync, handlers });
  const mounted = useRef(true);
  useEffect(() => {
    latest.current = { mutateAsync, handlers };
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [runner] = useState(() =>
    createLatestRunner<SliderSave, void>(
      async (save) => {
        await latest.current.mutateAsync(save.rows);
      },
      {
        onResult: (_, save) => {
          if (mounted.current) latest.current.handlers.onSaved(save);
        },
        onError: (error, save) => {
          latest.current.handlers.onFailed(save, error, mounted.current);
        },
      }
    )
  );
  return runner.push;
}
