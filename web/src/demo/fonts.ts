// Stands in for server/pdf/fonts.ts: a browser downloads the fonts, and only once a PDF is needed.
import interRegular from '@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf?url'
import interBold from '@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf?url'
import notoRegular from '@expo-google-fonts/noto-sans-devanagari/400Regular/NotoSansDevanagari_400Regular.ttf?url'
import notoBold from '@expo-google-fonts/noto-sans-devanagari/600SemiBold/NotoSansDevanagari_600SemiBold.ttf?url'

export const fonts: Record<string, Uint8Array> = {}
const files = { Inter400Regular: interRegular, Inter600SemiBold: interBold, Noto400Regular: notoRegular, Noto600SemiBold: notoBold }

export async function loadFonts() {
  await Promise.all(Object.entries(files).map(async ([name, url]) => {
    if (fonts[name]) return
    const response = await fetch(url)
    if (!response.ok) throw new Error('Missing font')
    fonts[name] = new Uint8Array(await response.arrayBuffer())
  }))
}
