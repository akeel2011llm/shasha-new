export const statuses = ['pending', 'approved', 'rejected', 'suspended', 'removed'] as const;
export type AccountStatus = typeof statuses[number];
export type Role = 'user' | 'admin';
export type Language = 'en' | 'ar';
export type Profile = { id: string; email: string | null; status: AccountStatus; role: Role; created_at: string; updated_at: string };
export const allowedTransitions: Record<AccountStatus, readonly AccountStatus[]> = {
  pending: ['approved', 'rejected', 'removed'],
  approved: ['suspended', 'removed'],
  rejected: ['approved', 'removed'],
  suspended: ['approved', 'removed'],
  removed: [],
};
export function nextStatuses(profile: Pick<Profile, 'role' | 'status'>): readonly AccountStatus[] {
  return profile.role === 'admin' ? [] : allowedTransitions[profile.status];
}
export function canAccess(profile: Pick<Profile, 'status'> | null, verified: boolean): boolean {
  return !!profile && verified && profile.status === 'approved';
}
export function normalizeEmail(value: string): string { return value.trim().toLowerCase(); }
export function validEmail(value: string): boolean {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
export function validOtp(value: string): boolean { return /^\d{6}$/.test(value); }
export const OTP_RESEND_DELAY_MS = 60_000;
export function otpRequestFailure(error: unknown): 'rateLimited' | 'challengeFailed' | 'sendError' {
  if (typeof error !== 'object' || error === null) return 'sendError';
  const { code, status } = error as { code?: unknown; status?: unknown };
  if (status === 429 || code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit') return 'rateLimited';
  if (code === 'captcha_failed') return 'challengeFailed';
  return 'sendError';
}
