// Classify a database quota rejection without logging image content or IDs.
// The screenshot RPCs raise Postgres program_limit_exceeded (54000) for the
// per-user screenshot quota; keep the message check for older deployments.
export type RpcFailure = {code?: unknown; message?: unknown} | null | undefined;

export function isScreenshotQuotaFailure(error: RpcFailure): boolean {
  if (!error || typeof error !== 'object') return false;
  if (error.code === '54000') return true;
  return typeof error.message === 'string' && /screenshot quota exceeded/i.test(error.message);
}

export function reserveFailureStatus(error: RpcFailure): number {
  if (isScreenshotQuotaFailure(error)) return 507;
  return error && typeof error === 'object' && error.code === 'PGRST202' ? 503 : 403;
}
