import { expect, it } from 'vitest';
import { calcInvoice, isInterState, lineAmount } from '../shared/calc.ts';
import { financialYear } from '../shared/format.ts';

const options = { gstRegistered: true, interState: false, pricesIncludeGst: true, roundToRupee: false };
const line = { qty: 1000, price: 10500, gstRate: 500, discount: null };

it('splits GST equally for inclusive, exclusive and odd-paisa bills', () => {
  expect(calcInvoice([line],null,options).totals).toMatchObject({ taxable: 10000, cgst: 250, sgst: 250, igst: 0, total: 10500 });
  expect(calcInvoice([line],null,{ ...options, pricesIncludeGst: false }).totals)
    .toMatchObject({ taxable: 10500, cgst: 263, sgst: 263, total: 11026 });
  expect(calcInvoice([{ ...line,price: 10512 }],null,options).totals)
    .toMatchObject({ taxable: 10012, cgst: 250, sgst: 250, total: 10512 });
});
it('uses IGST across states and charges no tax if unregistered', () => {
  expect(isInterState('19','')).toBe(false);
  expect(isInterState('19','07')).toBe(true);
  expect(calcInvoice([line],null,{ ...options,interState: true }).totals)
    .toMatchObject({ cgst: 0, sgst: 0, igst: 500 });
  expect(calcInvoice([line],null,{ ...options,gstRegistered: false,pricesIncludeGst: false }).totals)
    .toMatchObject({ taxable: 10500, cgst: 0, sgst: 0, igst: 0, total: 10500 });
});
it('distributes the bill discount on net lines by largest remainder and rounds half up', () => {
  const result = calcInvoice([{ ...line,price: 200,discount: { kind: 'percent',value: 5000 } },
    { ...line,price: 100 },{ ...line,price: 200 }],{ kind: 'amount',value: 7 },options);
  expect(result.lines.map(x => x.discount)).toEqual([102,2,3]);
  expect(result.totals).toMatchObject({ discount: 107, total: 393 });
  expect(lineAmount(250,102)).toBe(26);
  expect(calcInvoice([{ ...line,price: 150 }],null,{ ...options,roundToRupee: true }).totals)
    .toMatchObject({ total: 200, roundOff: 50 });
  expect(financialYear('2026-03-31')).toBe('25-26');
  expect(financialYear('2026-04-01')).toBe('26-27');
});
