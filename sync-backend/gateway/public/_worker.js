export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/room/")) return env.ASSETS.fetch(request);
    if (request.method !== "GET" || request.headers.has("Origin")) return env.SYNC.fetch(request);
    const headers = new Headers(request.headers);
    // Same-origin GET requests generally omit Origin.
    headers.set("Origin", "https://travel-ledger-sync-jiananwangg.pages.dev");
    return env.SYNC.fetch(new Request(request, { headers }));
  }
};
