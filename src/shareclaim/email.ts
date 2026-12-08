/**
 * TTTFG-5935 AC 6: the email a name-and-number request sends. To the broker who owns the matched client (the WhatsApp
 * claim's owner rule, on the client's most recent active policy), else the Insurance and Advice team. It tells them to
 * call the person on the number they gave and confirm who they are before the CRM's number is changed. It never holds the
 * ID number, and it isn't a claim: none was made.
 */
/** A name-and-number request (AC 3, AC 5), for the email (AC 6). Never the ID number. */
export interface NumberRequest {
    name: string;
    mobile: string;
    /** The matched contact, or null when no client matched. */
    contactId: string | null;
    /** The last 3 digits of the number on the CRM, when there is one. */
    masked: string | null;
    /** 'wrong-number': from the code page; 'no-code': no code could be sent. */
    reason: 'wrong-number' | 'no-code';
}

export const SUBJECT = 'Claim link: please call this person back';

/** Who the email goes to: the broker's address (a user that owns the client), or the team's mailbox. */
export interface Recipient { email: string; firstName?: string }

export function numberRequestEmail(r: NumberRequest, to: Recipient, contactUrl: string | null): { subject: string; bodyText: string } {
    const why = r.reason === 'wrong-number'
        ? 'They were starting a claim on TTT\'s claim link and said the mobile number we have for them isn\'t theirs any more, so they couldn\'t get the one-time code.'
        : 'They were starting a claim on TTT\'s claim link, and we couldn\'t send them a one-time code: no client matched what they entered, or the client has no mobile number on the CRM.';
    const lines = [
        `Hi ${to.firstName?.trim() || 'there'},`,
        '',
        'Someone asked TTT to contact them.',
        why,
        '',
        'Anyone can fill this in, so the name and number below are not checked:',
        `Name they gave (unverified): ${r.name}`,
        `Mobile number they gave (unverified): ${r.mobile}`,
        `Mobile number on the CRM: ${r.masked ? `ending in •••${r.masked}` : 'none'}`,
        `Client on the CRM: ${contactUrl ?? 'no client matched'}`,
        '',
        'Please:',
        ...(r.masked
            ? [
                '1. First call the client on the number already on the CRM (ending in •••' + r.masked + ') and check that they asked for this.',
                '2. If you can\'t reach them there, call the number they gave and confirm who they are the way you would for any change to their details.',
                '3. Only then update their mobile number on the CRM. Someone trying to take over a client\'s claims would ask for exactly this change.',
            ]
            : [
                '1. Call them on the number they gave.',
                '2. Confirm who they are before you change anything.',
                '3. Only then update their mobile number on the CRM.',
            ]),
        '',
        'No claim has been opened. Once their number is right, they can start the claim on the claim link again.',
        '',
        'This email was sent by TTT\'s claim link.',
    ];
    return { subject: SUBJECT, bodyText: lines.join('\n') };
}
