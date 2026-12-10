/**
 * Client replies for files handed to the TTT filing agent
 * (docs/PRD-whatsapp-intake-handover.md). The agent decides the type, year and
 * client later, so Tina only confirms THIS file arrived. ADR 0004: never a
 * claim about what is received or outstanding.
 */

/** Plain receipt for any file that isn't a recognised IRP5. */
export function buildIntakeReceiptAck(opts: { formLabel?: string } = {}): string {
    if (opts.formLabel) {
        return `Got your ${opts.formLabel}, thanks ✅ It's with our team now. Anything else I can help with?`;
    }
    return "Got it, thanks ✅ It's with our team now, and your consultant will let you know if anything else is needed. Anything else I can help with?";
}

/**
 * Tina's own read counts as an IRP5 only if it found SARS source codes or a
 * certificate number. Otherwise she sends the plain receipt and never names it.
 */
export function irp5ReadRecognised(read: { sourceCodes: string[]; certificateNumber: string | null }): boolean {
    return read.sourceCodes.length > 0 || !!read.certificateNumber;
}

/**
 * Client-facing note when the cert reads as another tax year. Gentle, no ask:
 * the agent's year rules and the consultant settle it.
 */
export function clientWrongYearNote(certYear: number | null | undefined, seasonYear: number): string | undefined {
    if (typeof certYear !== 'number' || certYear === seasonYear) return undefined;
    return `this one reads as the ${certYear} tax year, and we're working on ${seasonYear} returns now. If you meant to send a different one, just send it through too.`;
}

/**
 * Receipt for a State B lead's IRP5 when Tina's read recognised it. No advice
 * list: a lead has no profile yet, and the consultant picks the return up once
 * the lead is set up on eFiling.
 */
export function buildLeadIrp5Ack(opts: {
    employerName?: string | null;
    assessmentYear?: number | null;
    wrongYearNote?: string;
}): string {
    const from = opts.employerName ? ` from ${opts.employerName}` : '';
    const year = typeof opts.assessmentYear === 'number' ? ` for the ${opts.assessmentYear} tax year` : '';
    const note = opts.wrongYearNote ? ` Just so you know, ${opts.wrongYearNote}` : '';
    return `Got your IRP5${from}${year}, thanks ✅ It's safely with our team, and your consultant will work with it once your eFiling is set up.${note} Anything else I can help with?`;
}
