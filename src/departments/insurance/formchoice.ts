// GENERATED COPY of ttt-preseason-agent/src/departments/insurance/formchoice.ts (commit e59a166). Do not edit here:
// change the source and run scripts/sync-insurance-package.sh. Replaced by the shared package in TTTFG-4830.
/**
 * 14 Dec 2026 (the user): the claim link is becoming the main way a client reaches their forms, so on the link the client
 * picks the form for their insurer themselves ("Burst geyser", "Wheel and tyre") instead of Tina guessing from the kind of
 * claim. This is what the link shows for the forms an insurer has for one kind of claim.
 */
/** A form the client can pick: its row and what the link calls it. */
export interface FormChoice { id: string; label: string }

/**
 * What the link calls a form, by its riivo_claimform name. A form that isn't listed gets its name without the
 * insurer's name in front ("Howdie fast track geyser" -> "Fast track geyser").
 */
const LABELS: Record<string, string> = {
  'Howdie motor accident': 'Car accident or damage',
  'Howdie property loss or damage': 'Home or belongings: lost, stolen or damaged',
  'Howdie fast track geyser': 'Burst or leaking geyser',
  'Howdie motor extension': 'Car radio, locks or keys',
  'Howdie wheel and tyre': 'Wheel or tyre damaged by a road hazard',
};

/**
 * Forms that are only for a client who picks them on the claim link: a burst geyser, a car radio, a damaged wheel. They are
 * never chosen for the client (WhatsApp, the claim's email, a reminder): the general form for the kind of claim is, or the
 * generic list when an insurer has no general form for it. Which one is "general" can't come from load order, as both
 * would be active for the same insurer and kind of claim.
 */
export const LINK_ONLY_FORMS: ReadonlySet<string> = new Set([
  'Howdie fast track geyser',
  'Howdie motor extension',
  'Howdie wheel and tyre',
]);
export const isLinkOnly = (name: string): boolean => LINK_ONLY_FORMS.has(name);

/** What the link calls the generic list when it is offered as "none of these". */
export const SOMETHING_ELSE = 'Something else';

export function formChoiceLabel(name: string, provider?: string): string {
  const known = LABELS[name];
  if (known) return known;
  const bare = provider && name.toLowerCase().startsWith(provider.toLowerCase() + ' ') ? name.slice(provider.length + 1) : name;
  return bare.charAt(0).toUpperCase() + bare.slice(1);
}

/**
 * The forms the link offers: every active form row for the insurer and the kind of claim, the general form first (oldest
 * first; it is the one WhatsApp would use, and the one the page ticks), then the link-only forms. One form, or none, means
 * there is nothing to pick.
 */
export function formChoices(rows: readonly { id: string; name: string }[], generic?: { id: string }): FormChoice[] {
  const general = rows.filter((r) => !isLinkOnly(r.name));
  const own = rows.filter((r) => isLinkOnly(r.name));
  const list = [...general, ...own].map((r) => ({ id: r.id, label: formChoiceLabel(r.name) }));
  // No general form for this kind of claim: the client who is none of the above gets the generic list, as on WhatsApp.
  return !general.length && own.length && generic ? [...list, { id: generic.id, label: SOMETHING_ELSE }] : list;
}
