// A control's accessible name holds its visible label, word for word (WCAG 2.5.3, Label in Name; axe's
// `label-content-name-mismatch`): someone who speaks to their computer says what they see, and the control must
// answer to it. This is the rule as a unit test can read it, for a control named by `aria-label`: the text inside
// the control, with white space collapsed, must be in the name.
//
// The text is read as it is written in the markup, so two words in two elements with no space between them
// ("Applied" and "5", drawn apart by a gap) read as one word, "Applied5", which is how axe reads them too: the
// markup needs the space. Text the page never draws (the `hidden` attribute; a StableLabel's ghost, which only holds
// the button's width) is no part of the visible label.
//
// A browser is still the judge of what is visible; tests/theme/axe.spec.ts runs axe itself over every gallery page.

const NAMED_BY_LABEL = 'button[aria-label], a[href][aria-label], summary[aria-label], [role="button"][aria-label], [role="link"][aria-label], [role="tab"][aria-label], [role="menuitem"][aria-label], [role="checkbox"][aria-label], [role="radio"][aria-label], [role="switch"][aria-label], [role="option"][aria-label]';

const squash = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

const NEVER_DRAWN = "[hidden], .stable-label__ghost";

/** The text inside `el` as written, without the parts never drawn. */
export function writtenText(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll(NEVER_DRAWN).forEach((node) => node.remove());
  return squash(copy.textContent ?? "");
}

/** One line for each control under `root` whose `aria-label` does not hold the text written inside it. */
export function labelsNotInName(root: ParentNode): string[] {
  const out: string[] = [];
  for (const el of root.querySelectorAll(NAMED_BY_LABEL)) {
    const text = writtenText(el);
    if (text === "") continue;
    const name = squash(el.getAttribute("aria-label") ?? "");
    if (!name.includes(text)) out.push(`name "${name}" does not hold the text "${text}"`);
  }
  return out;
}
