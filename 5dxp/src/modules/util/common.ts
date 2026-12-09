import { Response } from "express";
import Long from "long";
import { Writer } from "protobufjs";


// sendResponse(message, res): Void
// Sends the server response to the client
export function sendResponse(message: Writer, res: Response)
{
    // Get the end of the message
    let end = message.finish();

    // Built the response data
    let r = res
        .header('Server', 'v388 wangan')
        .header('Content-Type', 'application/x-protobuf; revision=5112')
        .header('Content-Length', end.length.toString())
        .status(200);

    // Send the response to the client
    r.send(Buffer.from(end));
}


// getBigIntFromLong(n: Long): BigInt
// Given a Long data object, converts 
// it into a BigInt and returns it.
export function getBigIntFromLong(n: Long)
{
    // Create the default value
    let bigInt = BigInt(0);

    // If 'n' is a long data type
    if (n instanceof Long) 
    {
        // Perform the  bit-wise operations
        bigInt = bigInt | BigInt(n.high);
        bigInt = bigInt << BigInt(32);
        bigInt = bigInt | BigInt(n.low);
    }

    // Return the finished value
    return Number(bigInt);
}

export function sanitizeInput(value: any)
{
    return (value == null || value == undefined) ? undefined : value;
}


export function sanitizeInputNotZero(value: any)
{
    return (value !== null && value !== undefined && value !== 0) ? value : undefined;
}


export function getTimeStamp(date: Date = new Date())
{
    // Return a timestamp string for the current / provided time
    return String("[" + date.toLocaleString() + "]");
}


// sanitizeCardChipId(id): string
// Normalizes a raw banapass card chip ID into a stable, comparable string.
// Strips mojibake replacement characters and trailing zero padding
// generically (rather than matching one exact literal garbled string),
// so the same physical card always normalizes to the same ID regardless
// of exactly how its bytes got mangled on a given request. Ported from
// the Bayshore W5X fix - see that project's common.ts for the full
// writeup of the bug this fixes (inconsistent trimming between
// users.ts/cars.ts caused the same physical card to look like different
// users between requests).
export function sanitizeCardChipId(id: string | null | undefined): string
{
    if (!id) return '';

    return id
        .replace(/\uFFFD/g, '')   // strip mojibake replacement characters
        .replace(/0000$/, '')     // strip trailing zero padding
        .trim();
}