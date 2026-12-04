const SharedLedger = (() => {
  const origin = ""; // Set to the deployed Worker HTTPS URL before publishing.
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const conflict = () => new Error("相关账目刚被更新，请核对最新内容后重试");

  function newKey() {
    return Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function url(key) {
    return new URL("/room/" + key, origin);
  }

  async function write(key, revision, trip) {
    const response = await fetch(url(key), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision, trip }),
      signal: AbortSignal.timeout(12000)
    });
    if (response.status === 409) return { conflict: true, snapshot: await response.json() };
    if (response.status === 413 || response.status === 422) throw new Error("账本内容超出共享限制，修改未保存");
    if (!response.ok) throw new Error("同步服务暂时不可用，修改未确认");
    return { conflict: false, snapshot: await response.json() };
  }

  function socket(key) {
    const endpoint = url(key);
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

  return { origin, newKey, write, socket, merge, same };
})();
