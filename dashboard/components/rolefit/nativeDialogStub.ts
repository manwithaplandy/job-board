// jsdom has no <dialog> modal API and no CSS.escape, both of which Astryx's Dialog uses. A
// test that opens one (the board's résumé and invite dialogs) calls this first. Focus
// trapping, Escape and the scroll lock are the browser's, so they are checked in
// tests/theme/board.spec.ts, not here.
export function stubNativeDialog() {
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute("open"); };
  globalThis.CSS ??= {} as typeof CSS;
  CSS.escape ??= (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
}
