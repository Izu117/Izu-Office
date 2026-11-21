export const legacyNoticeText = "Giao diện Văn phòng 2D và Studio đã được gỡ. Bạn đang xem Bảng giao việc.";

/**
 * One compact, dismissible notice for a retired-scene URL. It is built once at load and never by the poll, so a dismissed
 * notice stays gone. Dismissing moves focus to `fallback` only when the dismiss button itself had focus.
 */
export function mountLegacyNotice(host: HTMLElement, alias: string | null, fallback: () => HTMLElement | undefined, doc: Document = document): HTMLElement | null {
  if (!alias) return null;
  const notice = doc.createElement("p");
  notice.className = "board-legacy";
  notice.setAttribute("role", "note");
  const text = doc.createElement("span");
  text.textContent = legacyNoticeText;
  const dismiss = doc.createElement("button");
  dismiss.type = "button";
  dismiss.textContent = "Đóng";
  dismiss.setAttribute("aria-label", "Đóng thông báo");
  dismiss.addEventListener("click", () => {
    const hadFocus = doc.activeElement === dismiss;
    notice.remove();
    if (hadFocus) fallback()?.focus({ preventScroll: true });
  });
  notice.append(text, dismiss);
  host.prepend(notice);
  return notice;
}
