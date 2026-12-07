import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ProjectionInput, ProjectionSettings } from '@shared/schema';
import { projectionApi } from '@/lib/tauri-api';
import { useCurrency } from '@/lib/currency';
import {
  bandInputs,
  pickRuns,
  projectionBaseKey,
  projectionViewType,
  type ProjectionRuns,
} from '@/utils/projection-band';
import { createLatestRunner } from '@/utils/latest-runner';

/** The three runs of a band (−2, 0, +2 p.p.), valued in `reportCurrency`. */
export async function fetchProjectionRuns(
  input: Omit<ProjectionInput, 'rateShift'>,
  reportCurrency: string
): Promise<ProjectionRuns> {
  const [lo, mid, hi] = await Promise.all(
    bandInputs(input).map((run) => projectionApi.calculate(run, reportCurrency))
  );
  return { lo, mid, hi };
}

export interface ProjectionRunsArgs {
  years: number;
  excludePersonalRealEstate: boolean;
  /** Unsaved rows laid over the stored parameters; empty = the stored parameters. */
  draft: readonly ProjectionSettings[];
}

export interface ProjectionRunsState {
  runs: ProjectionRuns | undefined;
  /** The stored runs' first load. */
  isLoading: boolean;
  /** The runs shown were calculated from the draft. */
  fromDraft: boolean;
  /** The draft could not be calculated: the runs shown are the stored ones, not the draft's. */
  draftFailed: boolean;
  /** The unsaved rows the shown runs were calculated with (none for the stored runs). */
  shownDraft: ProjectionSettings[];
  /** The stored runs failed to load and there is no earlier answer to show. */
  loadFailed: boolean;
  /** Why they failed (the backend's error), for the message. */
  loadError: unknown;
  /** Try the stored runs again. */
  reload: () => void;
}

interface DraftRequest {
  key: string;
  input: Omit<ProjectionInput, 'rateShift'>;
  currency: string;
}

/**
 * The projection band of the stored parameters (React Query), or of the stored parameters with a
 * draft over them while one exists (spec 2026-12-06 F and H3). Draft runs go through a latest-wins
 * runner: one request in flight, the newest draft next, the last result on screen meanwhile.
 * A draft run that fails (a rejected input, a failed call) is logged, drops the draft's stale
 * result and sets `draftFailed` until the next result arrives or the draft ends.
 */
export function useProjectionRuns({
  years,
  excludePersonalRealEstate,
  draft,
}: ProjectionRunsArgs): ProjectionRunsState {
  const { currencyCode, fxRevision } = useCurrency();
  const viewType = projectionViewType(years);
  const stored = useQuery<ProjectionRuns>({
    queryKey: [
      'projection',
      currencyCode,
      fxRevision,
      years,
      viewType,
      excludePersonalRealEstate,
      'band',
    ],
    queryFn: () =>
      fetchProjectionRuns(
        { horizonYears: years, viewType, excludePersonalRealEstate },
        currencyCode
      ),
    refetchOnMount: 'always',
  });

  const baseKey = projectionBaseKey({
    currency: currencyCode,
    fxRevision,
    years,
    excludePersonalRealEstate,
  });
  const draftKey = JSON.stringify(draft);
  // Counts the draft's beginnings and ends; it is part of every request's key, so a run that
  // resolves after its draft ended (or for a draft before the current one began) never matches
  const [epoch, setEpoch] = useState(0);
  const requestKey = JSON.stringify([baseKey, epoch]);
  const [draftResult, setDraftResult] = useState<{
    key: string;
    runs: ProjectionRuns;
    rows: ProjectionSettings[];
  } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [runner] = useState(() =>
    createLatestRunner<DraftRequest, ProjectionRuns>(
      (request) => fetchProjectionRuns(request.input, request.currency),
      {
        onResult: (runs, request) => {
          setDraftResult({ key: request.key, runs, rows: request.input.settings ?? [] });
          setFailedKey(null);
        },
        onError: (error, request) => {
          console.error('Projection draft run failed:', error);
          setDraftResult(null);
          setFailedKey(request.key);
        },
      }
    )
  );

  // A draft that begins or ends forgets its runs (state adjusted during render, not in an effect)
  const [hadDraft, setHadDraft] = useState(draft.length > 0);
  if (hadDraft !== draft.length > 0) {
    setHadDraft(draft.length > 0);
    setEpoch(epoch + 1);
    setDraftResult(null);
    setFailedKey(null);
  }

  useEffect(() => {
    if (draft.length === 0) {
      runner.reset();
      return;
    }
    runner.push({
      key: requestKey,
      input: { horizonYears: years, viewType, excludePersonalRealEstate, settings: [...draft] },
      currency: currencyCode,
    });
    // Keyed by baseKey and draftKey, which cover every value read here
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseKey, draftKey, epoch, runner]);

  // Nothing is delivered after unmount
  useEffect(() => () => runner.reset(), [runner]);

  const { runs, fromDraft, draftFailed, shownDraft } = pickRuns({
    draftActive: draft.length > 0,
    draftResult,
    failedKey,
    baseKey: requestKey,
    stored: stored.data,
  });
  return {
    runs,
    isLoading: stored.isLoading,
    fromDraft,
    draftFailed,
    shownDraft,
    loadFailed: stored.isError && stored.data === undefined,
    loadError: stored.error,
    reload: () => void stored.refetch(),
  };
}
