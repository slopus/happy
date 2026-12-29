// The least of happy-cluster's page API client (/api/v1/client.js), over the same routes: the fixtures' server serves it unless the real one was pushed.
window.happy = { kv: {
  async get(key) {
    const response = await fetch("/api/v1/kv/entry?key=" + encodeURIComponent(key));
    if (!response.ok) throw new Error("HTTP " + response.status);
    return (await response.json()).entry?.value;
  },
  async set(key, value) {
    const response = await fetch("/api/v1/kv/entry?key=" + encodeURIComponent(key), {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ value, writeId: "w" + Date.now() + Math.random().toString(16).slice(2) }),
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
  },
} };
