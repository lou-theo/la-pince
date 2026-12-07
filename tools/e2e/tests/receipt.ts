import { type ReceiptCaptureRead, receiptCaptureReadSchema } from '@la-pince/core';
import type { Browser } from '@playwright/test';

/** A row of an invented capture: a label, its price at the right edge, or an option under its dish, smaller and indented. */
export interface ReceiptLine {
  readonly text: string;
  readonly price?: string;
  readonly option?: boolean;
  readonly small?: boolean;
}

// The order of the mock-ups of the import, every name, number and amount invented: five dishes, two fees, 65,18 € in all.
export const pauletteOrder: readonly ReceiptLine[] = [
  { text: '20:43', small: true },
  { text: '< Commande n° 4821' },
  { text: 'Commande livrée' },
  { text: 'Bon appétit !' },
  { text: 'Chez Paulette Burgers' },
  { text: 'Livrée le 4 déc. à 20:41' },
  { text: 'Votre commande (5 produits)' },
  { text: '1 x Burger classique', price: '13,90 €' },
  { text: 'Cheddar', option: true },
  { text: '1 x Burger classique', price: '13,90 €' },
  { text: 'Bacon', option: true },
  { text: '1 x Menu poulet croustillant', price: '15,50 €' },
  { text: 'Sauce barbecue', option: true },
  { text: '1 x Wrap végétarien', price: '11,90 €' },
  { text: '1 x Frites patates douces', price: '4,50 €' },
  { text: 'Sous-total', price: '59,70 €' },
  { text: 'Frais de service', price: '2,49 €' },
  { text: 'Frais de livraison', price: '2,99 €' },
  { text: 'Total', price: '65,18 €' },
];

// The same order in two captures, as a phone scrolled down shows it: the first ends on the wrap, the second shows it again at its top under the
// header the app keeps fixed.
const wrapRow = pauletteOrder.findIndex((line) => line.text === '1 x Wrap végétarien');
export const pauletteTop: readonly ReceiptLine[] = pauletteOrder.slice(0, wrapRow + 1);
export const pauletteBottom: readonly ReceiptLine[] = [
  { text: '20:44', small: true },
  { text: '< Commande n° 4821' },
  ...pauletteOrder.slice(wrapRow),
];

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');

/** The page of an invented capture, its rows one under the other. */
const receiptPage = (lines: readonly ReceiptLine[]) => {
  const rows = lines
    .map((line) => {
      const style = line.option === true ? 'padding-left:28px;font-size:13px;color:#555' : line.small === true ? 'font-size:12px' : '';
      const price = line.price === undefined ? '' : `<span>${escape(line.price)}</span>`;
      return `<div class="row" style="${style}"><span>${escape(line.text)}</span>${price}</div>`;
    })
    .join('');
  return `<!doctype html><html><body style="margin:0;background:#fff;color:#111;font:16px/1.25 Arial,Helvetica,sans-serif">
      <style>.row{display:flex;justify-content:space-between;gap:12px;padding:7px 18px}</style>${rows}</body></html>`;
};

/**
 * A capture of an order as a delivery app shows it, drawn by the browser from these lines at the size of a phone's screenshot (390 px wide, three
 * pixels a point), and returned as a PNG: never a real capture.
 */
export async function receiptCapture(browser: Browser, lines: readonly ReceiptLine[]): Promise<Buffer> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
  const page = await context.newPage();
  await page.setContent(receiptPage(lines));
  const png = await page.screenshot({ fullPage: true, type: 'png' });
  await context.close();
  return png;
}

// The width of a capture as the phone keeps it, reduced after its reading.
const KEPT_WIDTH = 720;

const centsOf = (price: string) => Number(price.replace(/[^\d]/g, ''));

/**
 * One of these invented captures as the phone keeps it once read (`encodeStoredCapture`): a JPEG 720 px wide drawn by the browser, and its reading
 * as the reader gives it for such a capture, its boxes those of the rows drawn, in pixels of the JPEG; never a real capture nor a real reading.
 */
export async function keptCapture(browser: Browser, lines: readonly ReceiptLine[]): Promise<{ reading: ReceiptCaptureRead; jpeg: Uint8Array }> {
  const scale = KEPT_WIDTH / 390;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: scale });
  try {
    const page = await context.newPage();
    await page.setContent(receiptPage(lines));
    // Each row from its first letter to its last, in pixels of the picture.
    const boxes = await page.evaluate((factor) => {
      return [...document.querySelectorAll('.row')].map((row) => {
        const spans = [...row.querySelectorAll('span')].map((span) => span.getBoundingClientRect());
        const box = (pick: (rect: DOMRect) => number, choose: (...values: number[]) => number) => Math.round(choose(...spans.map(pick)) * factor);
        return {
          x0: box((rect) => rect.left, Math.min),
          y0: box((rect) => rect.top, Math.min),
          x1: box((rect) => rect.right, Math.max),
          y1: box((rect) => rect.bottom, Math.max),
        };
      });
    }, scale);
    const rows = lines.flatMap((line, index) => {
      const box = boxes[index];
      if (box === undefined || line.option === true || line.small === true) {
        return [];
      }
      const number = /Commande n° (\d+)/.exec(line.text)?.[1];
      if (number !== undefined) {
        return [{ role: 'orderNumber', box, text: number }];
      }
      if (line.text.startsWith('Livrée le')) {
        return [{ role: 'date', box, text: line.text, day: '2026-12-04' }];
      }
      if (line.price === undefined) {
        return index === lines.findIndex((other) => other.text.startsWith('Livrée le')) - 1 ? [{ role: 'title', box, text: line.text }] : [];
      }
      const amount = centsOf(line.price);
      const dish = /^1 x (.+)$/.exec(line.text)?.[1];
      if (dish !== undefined) {
        const options = lines.slice(index + 1).findIndex((next) => next.option !== true);
        const below = lines.slice(index + 1, index + 1 + (options < 0 ? lines.length : options)).map((option) => option.text);
        return [{ role: 'dish', box, text: dish, amount, quantity: 1, ...(below.length === 0 ? {} : { options: below }) }];
      }
      const role = line.text === 'Total' ? 'total' : line.text === 'Sous-total' ? 'subtotal' : 'fee';
      return [{ role, box, text: line.text, amount }];
    });
    const jpeg = await page.screenshot({ fullPage: true, type: 'jpeg', quality: 60 });
    return { reading: receiptCaptureReadSchema.parse({ status: 'read', platform: 'deliveroo', rows }), jpeg: new Uint8Array(jpeg) };
  } finally {
    await context.close();
  }
}
