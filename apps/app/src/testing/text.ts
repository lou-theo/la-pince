/** The text of an element as a screen reader says it: without what is hidden from it, an avatar's initial for one. */
export function spokenText(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) {
    hidden.remove();
  }
  return copy.textContent;
}

/** Finds the innermost element whose spoken text is `text`, or matches it: a sentence split by a name in bold, for one. */
export const spoken = (text: string | RegExp) => {
  const matches = (element: Element) => (typeof text === 'string' ? spokenText(element) === text : text.test(spokenText(element)));
  return (_: string, element: Element | null): boolean => element !== null && matches(element) && ![...element.children].some(matches);
};

/** The button that adds an expense in equal shares, whatever it says each one gives. */
export const addEqually = /^Ajouter( à parts égales| · .*)?$/;
