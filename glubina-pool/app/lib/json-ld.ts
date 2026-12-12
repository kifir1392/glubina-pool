// A script element ends at a literal closing tag, even inside a JSON string.
export function serializeJsonLd(value: object): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}
