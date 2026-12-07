import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ProjectionSettings } from '@shared/schema';
import { projectionApi } from '@/lib/tauri-api';

/**
 * Saves projection parameters (the dialog). Parameters are not money or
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
