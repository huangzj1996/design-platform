// A 32-byte MCP credential ends with two zero padding bits in base64url.
// cspell:ignore AEIMQUYcgkosw048
const mcpToken = /(?<![\w-])[\w-]{42}[AEIMQUYcgkosw048](?![\w-])/g;

export function sanitizeText(text: string, token?: string): string {
  const safe = token ? text.replaceAll(token, '[已隐藏]') : text;
  return safe
    .replace(
      /data:image\/[\w.+-]+;base64,[\w+/=-]+|iVBORw0KGgo[\w+/=-]*/gi,
      '[图片已隐藏]',
    )
    .replace(
      /\bBearer\s+[\w.+/=-]+|\b(?:sk-|gh(?:p|o|u|s|r)_|github_pat_)[\w-]{12,}/gi,
      '[已隐藏]',
    )
    .replace(mcpToken, '[已隐藏]')
    .replace(/\bBasic\s+([\w+/]+=*)/gi, (value, encoded: string) => {
      try {
        return atob(encoded).includes(':') ? '[已隐藏]' : value;
      } catch {
        return value;
      }
    })
    .replace(
      /(?:api[_-]?key|authorization|password|secret|(?<!\b(?:design|color|spacing|typography)[ \t_-]*)token|credential|cookie|signature)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;&}，；。！？、]+)/gi,
      '[已隐藏]',
    );
}
