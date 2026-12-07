
const BASE =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api';

async function request(path: string, options: RequestInit = {}) {
  const url = `${BASE}${path}`;
  const method = options.method || 'GET';

  console.log('[API] Request started:', {
    url,
    method,
    body: options.body
  });

  try {
    const response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...options.headers
      }
    });

    console.log('[API] Response status:', response.status);

    const text = await response.text();
    let data: any = {};

    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { message: text };
    }

    if (!response.ok) {
      throw new Error(
        data.error || data.message || `Request failed (${response.status})`
      );
    }

    console.log('[API] Success:', data);
    return data;

  } catch (error) {
    console.error('[API] Request failed:', error);
    throw error;
  }
}

export const api = {
  junctions: () => request('/junctions'),

  junction: (id: string) =>
    request(`/junctions/${id}`),

  history: (id: string, filters: any = {}) => {
    const q = new URLSearchParams({
      limit: '200',
      ...filters
    });

    return request(`/junctions/${id}/history?${q}`);
  },

  controllerHistory: (id: string) =>
    request(`/junctions/${id}/controller/history`),

  create: (body: any) =>
    request('/junctions', {
      method: 'POST',
      body: JSON.stringify(body)
    }),

  telemetry: (body: any) =>
    request('/telemetry/events', {
      method: 'POST',
      body: JSON.stringify(body)
    }),

  command: (id: string, body: any) =>
    request(`/junctions/${id}/commands`, {
      method: 'POST',
      body: JSON.stringify(body)
    }),

  emergency: (id: string, direction: string) =>
    request(`/junctions/${id}/emergency`, {
      method: 'POST',
      body: JSON.stringify({ direction })
    }),

  pendingCommands: (id: string) =>
    request(`/junctions/${id}/controller/commands`),

  ack: (body: any) =>
    request('/controller/ack', {
      method: 'POST',
      body: JSON.stringify(body)
    })
};
