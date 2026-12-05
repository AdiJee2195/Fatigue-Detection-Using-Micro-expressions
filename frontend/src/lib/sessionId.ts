const SESSION_ID_REGEX = /^[A-Za-z0-9._-]{1,64}$/;

export function sanitizeSessionId(
  id: string | null | undefined,
): string | null {
  if (!id) return null;
  const clean = id.trim();
  return SESSION_ID_REGEX.test(clean) ? clean : null;
}
