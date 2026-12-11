/**
 * Client reply for a file sent on WhatsApp (docs/PRD-whatsapp-intake-handover.md).
 * One plain receipt for every file, IRP5 or not, client or lead, hand-over on or
 * off (Luc, 2026-12-11): no type, employer or year named and no advice list. TTT
 * isn't ready for Tina to send the document list unprompted; it's still there
 * when a client asks. ADR 0004: never a claim about what is received or outstanding.
 */
export function buildIntakeReceiptAck(): string {
    return "Got it, thanks ✅ It's with our team now, and your consultant will let you know if anything else is needed. Anything else I can help with?";
}
