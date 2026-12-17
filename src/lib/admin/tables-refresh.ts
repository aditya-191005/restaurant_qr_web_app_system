export interface TablesRefreshCallbacks<T> {
  inFlightRef: { current: boolean };
  hasExistingData: boolean;
  setLoading: (loading: boolean) => void;
  setRefreshing: (refreshing: boolean) => void;
  setError: (error: string | null) => void;
  fetcher: () => Promise<T>;
  onSuccess: (data: T) => void;
}

/**
 * Coordinates table loading/refresh state while preventing duplicate simultaneous requests
 * and keeping existing table rows visible during background refreshes.
 */
export async function runTablesRefresh<T>({
  inFlightRef,
  hasExistingData,
  setLoading,
  setRefreshing,
  setError,
  fetcher,
  onSuccess,
}: TablesRefreshCallbacks<T>): Promise<boolean> {
  if (inFlightRef.current) {
    return false;
  }

  inFlightRef.current = true;
  setError(null);
  if (!hasExistingData) {
    setLoading(true);
  }
  setRefreshing(true);

  try {
    const data = await fetcher();
    onSuccess(data);
    return true;
  } catch (err) {
    setError(
      err instanceof Error
        ? err.message
        : "Unable to reach table management service.",
    );
    return false;
  } finally {
    inFlightRef.current = false;
    setLoading(false);
    setRefreshing(false);
  }
}
