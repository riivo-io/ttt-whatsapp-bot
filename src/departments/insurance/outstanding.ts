// GENERATED COPY of ttt-preseason-agent/src/departments/insurance/outstanding.ts (commit a9bd6c7). Do not edit here:
// change the source and run scripts/sync-insurance-package.sh. Replaced by the shared package in TTTFG-4830.
// The user (30 Nov 2026): on the pack step in My Day the broker sees what is still outstanding from the client, a list under
// Accept pack and Reject pack. They take off what isn't needed, add what is, and press Confirm. From then on Tina follows up
// on that list and nothing else: the morning reminder, her list in the chat and the missing-items form all read it.
//
// - The list lives on the claim, riivo_claim.riivo_outstandingitems, as JSON (OutstandingList). My Day writes it; nothing
//   here does. Until a broker confirms one, what is outstanding is worked out from the claim form, as before.
// - Once confirmed, an item the form still lacks counts as missing only when it is on the list (progress.ts onList). An item
//   the broker took off is never asked, listed or chased. One the form only lacks later (the SAPS step after a late answer)
//   isn't either: the broker's list is the list.
// - An item the broker added is a form item of its own for this claim (brokerItems): key `broker.<id>`, a file to send
//   ('evidence') or something to tell us ('question'). It is required and chased, so it is on the reminder and the missing-items
//   form, a file the client sends can be filed against it, and it is off the list once it is in.
// - Confirm also restarts the reminder clock (reminder.ts): day 1 is the day after Confirm, the broker's alert day 5, the phone
//   call day 10. When the list was empty and the broker put something on it, My Day also stamps riivo_outstandingfollowupon:
//   Tina follows up straight away (the email agent for an email claim), then every morning as usual.
//
// Pure. Older packs named what was missing without keys: an item without a key is matched by its name.
import type { QuestionItem } from './contracts';

/** The claim's column with the broker's list. */
export const OUTSTANDING_COLUMN = 'riivo_outstandingitems';
/** The claim's column My Day stamps when Confirm should send Tina's first follow-up now; cleared when it has gone. */
export const FOLLOW_UP_COLUMN = 'riivo_outstandingfollowupon';
/** The key of an item the broker added starts with this. */
export const BROKER_ITEM = 'broker.';

export interface OutstandingEntry {
  /** The form item's key (`broker.<id>` for one the broker added). Absent on a name read off an older pack: matched by name. */
  key?: string;
  /** What the broker sees, and for an added item what the client is asked for: "Photo of the driver's licence". */
  name: string;
  /** An item the broker added: a file to send, or something to tell us. */
  kind?: 'evidence' | 'question';
}

export interface OutstandingList {
  version: 1;
  /** When the broker pressed Confirm: the reminder clock starts again from here. */
  confirmedOn: string;
  /** The systemuser who confirmed it. */
  confirmedBy?: string;
  items: OutstandingEntry[];
}

/** The claim's list, or undefined when there is none, or it can't be read (what's outstanding is then worked out, as before). */
export function parseOutstanding(json: string | null | undefined): OutstandingList | undefined {
  if (!json?.trim()) return undefined;
  try {
    const v = JSON.parse(json) as Partial<OutstandingList>;
    if (!v || typeof v !== 'object' || !Array.isArray(v.items) || typeof v.confirmedOn !== 'string' || Number.isNaN(Date.parse(v.confirmedOn))) return undefined;
    const items = v.items.flatMap((i): OutstandingEntry[] => {
      const name = typeof i?.name === 'string' ? i.name.trim() : '';
      if (!name) return [];
      const key = typeof i.key === 'string' && i.key.trim() ? i.key.trim() : undefined;
      const kind = i.kind === 'question' || i.kind === 'evidence' ? i.kind : undefined;
      return [{ ...(key ? { key } : {}), name, ...(kind ? { kind } : {}) }];
    });
    return { version: 1, confirmedOn: v.confirmedOn, ...(typeof v.confirmedBy === 'string' ? { confirmedBy: v.confirmedBy } : {}), items };
  } catch {
    return undefined;
  }
}

export const isBrokerItem = (key: string) => key.startsWith(BROKER_ITEM);

/** "Proof of purchase" -> "proof of purchase", for the middle of a sentence; "SAPS slip" stays as it is. */
const inSentence = (name: string) => (/^[A-Z][A-Z]/.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1));

/** The items the broker added, as the claim's own form items: required and chased, with no condition. */
export function brokerItems(list: OutstandingList | undefined): QuestionItem[] {
  return (list?.items ?? []).filter((i) => i.key && isBrokerItem(i.key)).map((i) => ({
    key: i.key!,
    kind: i.kind ?? 'evidence',
    prompt: i.name,
    name: inSentence(i.name),
    answerType: i.kind === 'question' ? 'text' : 'document',
    required: true,
    chase: true,
  }));
}

/** A name as the list compares it: "the photo of the damage" and "Photo of the damage" are the same item. */
export const sameName = (name: string) => name.trim().toLowerCase().replace(/^the\s+/, '').replace(/\s+/g, ' ').replace(/[.!]$/, '');

/** Whether an item is on the broker's list, by key, else by name. No list: everything is (what's outstanding is worked out). */
export function onList(list: OutstandingList | undefined, key: string, name: string): boolean {
  if (!list) return true;
  const n = sameName(name);
  return list.items.some((i) => (i.key ? i.key === key : sameName(i.name) === n));
}
