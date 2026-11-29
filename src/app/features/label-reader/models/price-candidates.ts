import { parseDecimal } from '../../../shared/locale-preferences.ts';

const decimalPrice = String.raw`(?<![\d.,-])(?:\d{1,3}(?:\.\d{3})+,[ \t]*\d{2}|\d{1,3}(?:,\d{3})+\.[ \t]*\d{2}|\d+[ \t]*[,.][ \t]*\d{2})(?![\d.,])`;
const pricePattern = new RegExp(decimalPrice, 'g');
const unitPricePattern = new RegExp(String.raw`(?:\$|€)[ \t]*\/[ \t]*(?:kg|g|ml|l|un)\b[ \t]*:?[ \t]*(${decimalPrice})`, 'gi');

function uniquePrices(matches: Iterable<RegExpMatchArray>, group: number): number[] {
  const values = Array.from(matches, match => parseDecimal((match[group] ?? '').replace(/\s/g, ''), 2));
  return [...new Set(values.filter((value): value is number => value !== null && Number.isFinite(value) && value <= 100000000))];
}

export function unitPriceCandidates(text: string): number[] {
  return uniquePrices(text.matchAll(unitPricePattern), 1);
}

export function priceCandidates(text: string): number[] {
  const unitPrices = unitPriceCandidates(text);
  return unitPrices.length ? unitPrices : uniquePrices(text.matchAll(pricePattern), 0);
}
