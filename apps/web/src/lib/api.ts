export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
    cache: "no-store",
  });

  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      msg = data.detail || data.message || msg;
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(msg, res.status);
  }

  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    return res.json() as Promise<T>;
  }
  return res as unknown as T;
}

export interface StreamCallbacks {
  onUserSaved?: (data: { message_id: string; title: string }) => void;
  onSources?: (data: {
    sources: Array<{
      num: number;
      chunk_id: string;
      document_id: string;
      document_name: string;
      page_number: number;
      section_title?: string | null;
      snippet: string;
      score: number;
    }>;
    max_confidence: number;
    doc_count: number;
  }) => void;
  onToken?: (text: string) => void;
  onDone?: (data: {
    message_id: string;
    title: string;
    model_name: string;
    latency_ms: number;
    followups: string[];
    citations: Array<{
      id: string;
      chunk_id: string;
      document_id: string;
      document_name: string;
      page_number: number;
      section_title?: string | null;
      snippet: string;
      citation_num: number;
      score: number;
    }>;
  }) => void;
  onError?: (msg: string) => void;
}

export async function streamChatMessage(
  conversationId: string,
  content: string,
  mode: string,
  callbacks: StreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`/api/v1/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ content, mode }),
    signal,
  });

  if (!res.ok || !res.body) {
    let errText = `Stream error (${res.status})`;
    try {
      const data = await res.json();
      errText = data.detail || errText;
    } catch {
      // ignore
    }
    callbacks.onError?.(errText);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";

    for (const block of blocks) {
      if (!block.trim()) continue;
      let event = "message";
      let dataStr = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) {
          event = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataStr += line.slice(5).trim();
        }
      }
      if (!dataStr) continue;
      try {
        const parsed = JSON.parse(dataStr);
        if (event === "user_saved") callbacks.onUserSaved?.(parsed);
        else if (event === "sources") callbacks.onSources?.(parsed);
        else if (event === "token") callbacks.onToken?.(parsed.text || "");
        else if (event === "done") callbacks.onDone?.(parsed);
        else if (event === "error") callbacks.onError?.(parsed.message || "Error");
      } catch {
        // ignore malformed chunk
      }
    }
  }
}
