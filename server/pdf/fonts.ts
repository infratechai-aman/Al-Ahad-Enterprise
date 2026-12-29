import { createRequire } from 'node:module';

const { resolve } = createRequire(import.meta.url);
const inter = (weight: string) => resolve(`@expo-google-fonts/inter/${weight}/Inter_${weight}.ttf`);
const noto = (weight: string) => resolve(`@expo-google-fonts/noto-sans-devanagari/${weight}/NotoSansDevanagari_${weight}.ttf`);

export const fonts: Record<string, string | Uint8Array> = {
  Inter400Regular: inter('400Regular'), Inter600SemiBold: inter('600SemiBold'),
  Noto400Regular: noto('400Regular'), Noto600SemiBold: noto('600SemiBold'),
};
