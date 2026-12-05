// Masks email addresses as "<firstChar>***@<domain>" so full founder emails are never exposed
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf("@");
  if (atIndex <= 0) return null;
  const firstChar = trimmed[0];
  const domain = trimmed.slice(atIndex + 1);
  if (!domain) return null;
  return `${firstChar}***@${domain}`;
}
