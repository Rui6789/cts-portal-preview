/** Localize built-in category labels only; retain canonical values for filtering and saves. */
export function categoryLabel(category: string, t: (source: string) => string): string {
  return category === '服务产品' || category === '经营分析' ? t(category) : category;
}
