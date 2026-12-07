import { type CaptureVersion, MAX_RECEIPT_CAPTURES, type OcrBox, type Operation, type ReceiptCaptureRead } from '@la-pince/core';

/**
 * The reading of a capture with its boxes in pixels of the kept JPEG (decision on the storage of captures, point f): the engine gives them in pixels
 * of the original, which the kept capture shrinks by the ratio of the two widths, its height following in proportion; rounded to the pixel, which
 * keeps the stored reading short.
 */
export function readingInKeptPixels(reading: ReceiptCaptureRead, originalWidth: number, keptWidth: number): ReceiptCaptureRead {
  const ratio = keptWidth / originalWidth;
  const scaled = (box: OcrBox): OcrBox => ({
    x0: Math.round(box.x0 * ratio),
    y0: Math.round(box.y0 * ratio),
    x1: Math.round(box.x1 * ratio),
    y1: Math.round(box.y1 * ratio),
  });
  return { ...reading, rows: reading.rows.map((row) => ({ ...row, box: scaled(row.box) })) };
}

/** A capture as the outbox keeps it until it is sent: the value encoded once, and the version drawn from it. */
export interface EncodedCapture {
  readonly version: CaptureVersion;
  readonly value: Uint8Array<ArrayBuffer>;
}

/** The captures a revision cites, none on a deletion. */
export function capturesOf(operation: Operation): readonly CaptureVersion[] {
  return 'entry' in operation ? (operation.captures ?? []).map((capture) => capture.version) : [];
}

/**
 * The revision citing `added` after the captures it cites already (a change copies those of the revision it changes), each once, `MAX_RECEIPT_CAPTURES`
 * at most; gives the versions added and those left out for want of room. A deletion cites none: every one is left out.
 */
export function withCaptures(
  operation: Operation,
  added: readonly CaptureVersion[],
): { readonly operation: Operation; readonly added: readonly CaptureVersion[]; readonly leftOut: readonly CaptureVersion[] } {
  if (!('entry' in operation)) {
    return { operation, added: [], leftOut: [...added] };
  }
  const cited = capturesOf(operation);
  const fresh = added.filter((version, index) => !cited.includes(version) && added.indexOf(version) === index);
  const room = Math.max(0, MAX_RECEIPT_CAPTURES - cited.length);
  const kept = fresh.slice(0, room);
  const versions = [...cited, ...kept];
  return {
    operation: versions.length === 0 ? operation : { ...operation, captures: versions.map((version) => ({ version })) },
    added: kept,
    leftOut: fresh.slice(room),
  };
}

/** The revision without the capture `version`, which the server did not keep: never cited by a revision sent; without its field when it cited that one alone. */
export function withoutCapture(operation: Operation, version: CaptureVersion): Operation {
  if (!('entry' in operation) || operation.captures === undefined) {
    return operation;
  }
  const { captures, ...rest } = operation;
  const left = captures.filter((capture) => capture.version !== version);
  if (left.length === captures.length) {
    return operation;
  }
  return left.length === 0 ? rest : { ...rest, captures: left };
}

/** A report of captures not kept, by the revision that brought them. */
export interface NotKeptReport {
  readonly revision: string;
  readonly notKept: number;
  readonly total: number;
}

/**
 * The captures not kept out of those brought, told in one band: the reports of a revision add their captures not kept and share its total (each
 * says every capture it brought), those of several revisions add up.
 */
export function notKeptCount(reports: readonly NotKeptReport[]): { readonly notKept: number; readonly total: number } {
  const byRevision = new Map<string, { notKept: number; total: number }>();
  for (const { revision, notKept, total } of reports) {
    const before = byRevision.get(revision);
    byRevision.set(revision, { notKept: (before?.notKept ?? 0) + notKept, total: Math.max(before?.total ?? 0, total) });
  }
  let count = { notKept: 0, total: 0 };
  for (const revision of byRevision.values()) {
    count = { notKept: count.notKept + revision.notKept, total: count.total + revision.total };
  }
  return count;
}
