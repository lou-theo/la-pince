const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Bytes in base64url without padding (RFC 4648, section 5), written here since the core is typed without `btoa`. */
export function toBase64Url(bytes: Uint8Array): string {
  let text = '';
  let value = 0;
  let bits = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      text += BASE64URL.charAt((value >> bits) & 63);
    }
    value &= (1 << bits) - 1;
  }
  // The bits left, 2 or 4, padded with zeros into a last character.
  return bits === 0 ? text : text + BASE64URL.charAt((value << (6 - bits)) & 63);
}
