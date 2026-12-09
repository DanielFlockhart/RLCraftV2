/** An explicit public origin supports private HTTPS proxies that rewrite Host. */
export function allowedControlOrigin(
  origin: string | null,
  host: string | null,
  publicOrigin = "",
) {
  if (!origin || !host) return false;
  try {
    const url = new URL(origin);
    if (!["http:", "https:"].includes(url.protocol) || url.origin !== origin)
      return false;
    if (publicOrigin) {
      const configured = new URL(publicOrigin);
      if (
        configured.protocol !== "https:" ||
        configured.origin !== publicOrigin
      )
        return false;
      if (origin === configured.origin) return true;
      // Host-loopback access is retained for SSH tunnels and cloud verification.
      return (
        ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
        url.host === host
      );
    }
    return url.host === host;
  } catch {
    return false;
  }
}
