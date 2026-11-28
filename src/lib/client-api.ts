export async function requestJson<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status}).`);
  if (data === null && response.status !== 204) throw new Error("The server returned an invalid response.");
  return data as T;
}
export function errorMessage(error: unknown) { return error instanceof Error ? error.message : "Request failed. Please try again."; }
