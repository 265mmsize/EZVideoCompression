export interface AuthStatus {
  enabled: boolean;
  view: 'workspace' | 'locked' | 'cover';
  retryAfterMs: number;
}
