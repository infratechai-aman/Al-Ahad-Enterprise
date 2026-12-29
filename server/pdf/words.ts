const small = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens = 'zero ten twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const scales = [[10000000, 'crore'], [100000, 'lakh'], [1000, 'thousand'], [100, 'hundred']] as const;

function words(n: number): string {
  if (n < 20) return small[n]!;
  for (const [value, unit] of scales) {
    if (n >= value) return words(Math.floor(n / value)) + ' ' + unit + (n % value ? ' ' + words(n % value) : '');
  }
  return tens[Math.floor(n / 10)]! + (n % 10 ? ' ' + words(n % 10) : '');
}

export function amountInWords(amount: number): string {
  if (!Number.isSafeInteger(amount)) throw new RangeError('Expected whole paise.');
  const rupees = Math.floor(Math.abs(amount) / 100);
  const paise = Math.abs(amount) % 100;
  let text = (amount < 0 ? 'minus ' : '') + words(rupees) + (rupees === 1 ? ' rupee' : ' rupees');
  if (paise) text += ' and ' + words(paise) + (paise === 1 ? ' paisa' : ' paise');
  return text[0]!.toUpperCase() + text.slice(1) + ' only';
}
