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
        .header('Content-Type', 'application/x-protobuf; revision=8053')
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

const requestIp = require('request-ip');

export function getClientIp(req: any): string {
    if (!req) return '';
    let ip: string | null = null;
    try {
        ip = requestIp.getClientIp(req);
    } catch {
        ip = null;
    }
    if (!ip) {
        ip = req.ip || req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || req.connection?.remoteAddress || '';
    }
    if (typeof ip === 'string') {
        if (ip.includes(',')) {
            ip = ip.split(',')[0].trim();
        }
        if (ip.startsWith('::ffff:')) {
            ip = ip.substring(7);
        }
        if (ip === '::1') {
            ip = '127.0.0.1';
        }
    }
    return ip || '';
}

export async function trackUserIp(
    prismaClient: any,
    user: { id: number; ipAddress?: string | null; ipHistory?: string[] },
    clientIp: string
): Promise<void> {
    if (!clientIp || typeof clientIp !== 'string') return;
    const trimmedIp = clientIp.trim();
    if (!trimmedIp) return;

    const currentHistory = Array.isArray(user.ipHistory) ? [...user.ipHistory] : [];
    let needsUpdate = false;
    const dataToUpdate: { ipAddress?: string; ipHistory?: string[] } = {};

    if (user.ipAddress !== trimmedIp) {
        dataToUpdate.ipAddress = trimmedIp;
        user.ipAddress = trimmedIp;
        needsUpdate = true;
    }

    if (!currentHistory.includes(trimmedIp)) {
        currentHistory.push(trimmedIp);
        dataToUpdate.ipHistory = currentHistory;
        user.ipHistory = currentHistory;
        needsUpdate = true;
    }

    if (needsUpdate) {
        try {
            await prismaClient.user.update({
                where: { id: user.id },
                data: dataToUpdate
            });
        } catch (err) {
            console.error(`Failed to update IP tracking for user ${user.id}:`, err);
        }
    }
}
