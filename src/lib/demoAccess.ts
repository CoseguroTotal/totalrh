const FN_BASE = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`;

async function callDemoFn(fn: string, body: unknown) {
  const res = await fetch(`${FN_BASE}/${fn}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(payload.error || "No se pudo completar la operación") as Error & { retryAt?: string };
    err.retryAt = payload.retryAt;
    throw err;
  }
  return payload;
}

export function requestDemoCode(data: { nombre: string; email: string; empresa?: string; telefono?: string }) {
  return callDemoFn("demo-request-code", data);
}

export function verifyDemoCode(email: string, codigo: string) {
  return callDemoFn("demo-verify-code", { email, codigo });
}

export function verifyMasterCode(codigo: string) {
  return callDemoFn("demo-master-code", { codigo });
}
