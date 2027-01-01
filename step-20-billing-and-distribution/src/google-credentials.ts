/** Cloudflare secret prompts store pasted quote characters literally. */
export function googleCredential(value: string | undefined): string {
  const trimmed = value?.trim() ?? "";
  if (trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
     (trimmed.startsWith("'") && trimmed.endsWith("'")))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function configuredGoogleCredentials(clientId: string | undefined, clientSecret: string | undefined) {
  const id = googleCredential(clientId);
  const secret = googleCredential(clientSecret);
  return id && secret && !id.startsWith("replace-with-") && !secret.startsWith("replace-with-")
    ? { clientId: id, clientSecret: secret }
    : null;
}
