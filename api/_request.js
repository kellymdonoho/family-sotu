export function parseObjectBody(body) {
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return null;
    }
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  return body;
}

export function boundedStringList(value, maxItems, maxLength) {
  if (!Array.isArray(value) || value.length > maxItems) return null;
  if (value.some((item) => typeof item !== "string" || item.length > maxLength)) return null;
  return value.map((item) => item.trim()).filter(Boolean);
}
