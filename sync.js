const SharedLedger = (() => {
  const origin = "https://travel-ledger-sync-jiananwangg.pages.dev";
  const origins = [origin, "https://travel-ledger-sync.jiananwangg.workers.dev"];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const conflict = () => new Error("相关账目刚被更新，请核对最新内容后重试");

  function newKey() {
    return Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function url(key, endpoint) {
    return new URL("/room/" + key, origins[endpoint]);
  }

  async function write(key, revision, trip, preferred = 0) {
    const body = JSON.stringify({ revision, trip });
    for (const endpoint of [preferred, alternate(preferred)]) {
      let response;
      try {
        response = await fetch(url(key, endpoint), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body,
          signal: AbortSignal.timeout(6500)
        });
      } catch { continue; }
      if (response.status === 413 || response.status === 422) throw new Error("账本内容超出共享限制，修改未保存");
      if (!response.ok && response.status !== 409) continue;
      let snapshot;
      try { snapshot = await response.json(); } catch { continue; }
      if (response.ok && (!snapshot?.trip || !Number.isSafeInteger(snapshot.revision))) continue;
      // A lost response can be retried through another route to the same room.
      if (same(snapshot?.trip, trip)) return { conflict: false, snapshot, endpoint };
      return { conflict: response.status === 409, snapshot, endpoint };
    }
    throw new Error("同步服务暂时不可用，修改未确认，请检查最新账目后重试");
  }

  const alternate = endpoint => (endpoint + 1) % origins.length;

  function socket(key, target = 0) {
    const endpoint = url(key, target);
    endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
    return new WebSocket(endpoint);
  }

  function merge(base, next, latest) {
    const result = structuredClone(latest);
    if (!same(base.name, next.name)) {
      if (latest.name !== base.name && latest.name !== next.name) throw conflict();
      result.name = next.name;
    }

    // Member edits can change payer and split data across the entire ledger.
    if (!same(base.members, next.members)) {
      if (!same(base.members, latest.members) || !same(base.expenses, latest.expenses)) throw conflict();
      result.members = next.members;
      result.expenses = next.expenses;
      return result;
    }
    if (same(base.expenses, next.expenses)) return result;
    if (!same(base.members, latest.members)) throw conflict();

    const before = new Map(base.expenses.map(entry => [entry.id, entry]));
    const after = new Map(next.expenses.map(entry => [entry.id, entry]));
    const current = new Map(latest.expenses.map(entry => [entry.id, entry]));
    const additions = [];
    for (const [id, entry] of after) {
      if (before.has(id)) continue;
      if (!current.has(id)) additions.push(entry);
      else if (!same(current.get(id), entry)) throw conflict();
    }
    for (const [id, original] of before) {
      const change = after.get(id);
      if (same(change, original)) continue;
      if (!same(current.get(id), original) && !same(current.get(id), change)) throw conflict();
      if (change) current.set(id, change);
      else current.delete(id);
    }
    result.expenses = [...additions, ...current.values()];
    return result;
  }

  return { origin, newKey, write, socket, alternate, merge, same };
})();
