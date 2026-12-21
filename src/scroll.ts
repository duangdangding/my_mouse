/** 页面内部重建 DOM 时保留右侧主内容区的滚动位置。 */
export function preserveContentScroll(page: HTMLElement, update: () => void): void {
  const scroller = page.closest<HTMLElement>(".content");
  const scrollTop = scroller?.scrollTop;
  update();
  if (scroller && scrollTop !== undefined) scroller.scrollTop = scrollTop;
}
