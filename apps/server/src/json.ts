/** The value of a JSON text, or `undefined` when it is not JSON, which the schema reading it then refuses. */
export function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
