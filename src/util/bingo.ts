// Daily bingo helper.
//
// - getDailyBingoCard(): takes the bingo numbers from config.json and shuffles their order,
//   differently every day, the same for every player on the same day. The free square (0) stays in the middle.
// - isNewBingoDay(): tells you if a player's last activity was on an earlier day (so their progress should reset).
// - resetAcquiredBingoNumbers(): clears acquiredBingoNumbers in the database (everyone, or one player).
// - resetPlayerBingoIfNewDay(): resets one player only if their last activity was on an earlier day.
// - startDailyBingoReset(): resets everyone automatically when the bingo day changes.
// - getCompletedLines() / isFullCard(): tells which bingo lines (or the whole card) are complete.
// - checkBingoReward(): call it when a player gets a new number. It runs your reward code
//   exactly once for each newly completed line (and once more for the full card).
//
// A bingo day runs from 07:00 to 06:59 in Jakarta (UTC+7).
//
// Usage (in your server start-up, after Prisma is ready):
//     import { startDailyBingoReset } from "./bingo";
//     startDailyBingoReset(prisma.carState); // use the Prisma model that has acquiredBingoNumbers

import fs from "fs";
import path from "path";

const FREE_SQUARE_INDEX = 12; // middle of the 5x5 card
const CARD_SIZE = 25;
const DAY_MS = 24 * 60 * 60 * 1000;

// Where the last reset day is remembered, so a restart never resets twice in one day
// (and a reset missed while the server was off is caught up on the next start).
const RESET_STATE_FILE = path.join(process.cwd(), "bingo-reset.json");

// How long to wait before retrying if the database reset fails.
const RETRY_MS = 60 * 1000;

// Minimal shape of a Prisma model delegate (e.g. prisma.carState).
// Any model with an acquiredBingoNumbers Int[] field fits.
export interface BingoModel {
    updateMany(args: {
        where?: any;
        data: { acquiredBingoNumbers: number[] };
    }): Promise<{ count: number }>;
}

// Whole days since the epoch. The day changes at 00:00 UTC, which is 07:00 in Jakarta.
export function getBingoDayNumber(date: Date = new Date()): number {
    return Math.floor(date.getTime() / DAY_MS);
}

// Small seeded random generator: the same seed always gives the same sequence
function mulberry32(seed: number): () => number {
    let a = seed >>> 0;

    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Today's bingo card: the same numbers as in config.json, in a new order each day.
// Expects 25 numbers with 0 as the free square. Anything else is returned unchanged.
export function getDailyBingoCard(baseNumbers: number[], date: Date = new Date()): number[] {
    if (!Array.isArray(baseNumbers) || baseNumbers.length !== CARD_SIZE) {
        return baseNumbers;
    }

    const numbers = baseNumbers.filter((n) => n !== 0);

    // Shuffle (Fisher-Yates) with a generator seeded by today's date
    const random = mulberry32(getBingoDayNumber(date) * 7919 + 12345);

    for (let i = numbers.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [numbers[i], numbers[j]] = [numbers[j], numbers[i]];
    }

    // Put them on the card, leaving the middle square free (0)
    const card: number[] = [];
    let next = 0;

    for (let i = 0; i < CARD_SIZE; i++) {
        card.push(i === FREE_SQUARE_INDEX ? 0 : numbers[next++]);
    }

    return card;
}

// True if the given time (Unix seconds) was on an earlier day than today.
// 0 / missing counts as "earlier", so a brand new player starts with a fresh card.
export function isNewBingoDay(lastTimeSeconds: number | null | undefined, now: Date = new Date()): boolean {
    if (!lastTimeSeconds) return true;

    return getBingoDayNumber(new Date(lastTimeSeconds * 1000)) < getBingoDayNumber(now);
}

// ---------------- COMPLETION + REWARD ----------------

// All 12 lines of the 5x5 card as card indexes: 5 rows, 5 columns, 2 diagonals.
export const BINGO_LINES: number[][] = (() => {
    const five = [0, 1, 2, 3, 4];
    const lines: number[][] = [];

    for (let r = 0; r < 5; r++) lines.push(five.map((c) => r * 5 + c)); // rows
    for (let c = 0; c < 5; c++) lines.push(five.map((r) => r * 5 + c)); // columns
    lines.push(five.map((i) => i * 5 + i));                             // diagonal
    lines.push(five.map((i) => i * 5 + (4 - i)));                       // anti-diagonal

    return lines;
})();

// Numbers the player has, plus the free square (0), which always counts.
function ownedSet(acquired: number[]): Set<number> {
    const owned = new Set<number>(acquired ?? []);
    owned.add(0);
    return owned;
}

// Indexes (into BINGO_LINES) of every line that is complete.
export function getCompletedLines(card: number[], acquired: number[]): number[] {
    if (!Array.isArray(card) || card.length !== CARD_SIZE) return [];

    const owned = ownedSet(acquired);
    const done: number[] = [];

    BINGO_LINES.forEach((line, index) => {
        if (line.every((cell) => owned.has(card[cell]))) done.push(index);
    });

    return done;
}

// True if every square on the card is owned.
export function isFullCard(card: number[], acquired: number[]): boolean {
    if (!Array.isArray(card) || card.length !== CARD_SIZE) return false;

    const owned = ownedSet(acquired);
    return card.every((n) => owned.has(n));
}

export interface BingoRewardEvent {
    newLines: number[];   // lines completed by this new number
    totalLines: number;   // lines complete now
    fullCard: boolean;    // true if this number completed the whole card
}

// Call this when a player gets new numbers. Pass the numbers from BEFORE and AFTER.
// It only rewards what is NEW, so the same line is never rewarded twice.
// Returns the event if a reward ran, or null if nothing new was completed.
export async function checkBingoReward(
    card: number[],
    before: number[],
    after: number[],
    onReward: (event: BingoRewardEvent) => Promise<void> | void
): Promise<BingoRewardEvent | null> {
    if (!Array.isArray(card) || card.length !== CARD_SIZE) return null;

    const hadLines = new Set(getCompletedLines(card, before));
    const nowLines = getCompletedLines(card, after);

    const newLines = nowLines.filter((line) => !hadLines.has(line));
    const fullCard = isFullCard(card, after) && !isFullCard(card, before);

    if (newLines.length === 0 && !fullCard) return null;

    const event: BingoRewardEvent = {
        newLines,
        totalLines: nowLines.length,
        fullCard,
    };

    await onReward(event);
    return event;
}

// ---------------- DATABASE RESET ----------------

// Clears acquiredBingoNumbers. With no "where" it resets EVERY row.
// Returns how many rows were reset.
export async function resetAcquiredBingoNumbers(model: BingoModel, where?: any): Promise<number> {
    const result = await model.updateMany({
        ...(where ? { where } : {}),
        data: { acquiredBingoNumbers: [] },
    });

    return result.count;
}

// Resets one player's acquiredBingoNumbers only if their last activity was on an earlier bingo day.
// Returns true if a reset happened.
// Example: await resetPlayerBingoIfNewDay(prisma.carState, { carId }, lastBingoTime);
export async function resetPlayerBingoIfNewDay(
    model: BingoModel,
    where: any,
    lastTimeSeconds: number | null | undefined,
    now: Date = new Date()
): Promise<boolean> {
    if (!isNewBingoDay(lastTimeSeconds, now)) return false;

    await resetAcquiredBingoNumbers(model, where);
    return true;
}

// ---- Remembering the last reset day ----

function readLastResetDay(): number | null {
    try {
        const data = JSON.parse(fs.readFileSync(RESET_STATE_FILE, "utf8"));
        return typeof data.lastResetDay === "number" ? data.lastResetDay : null;
    } catch {
        return null;
    }
}

function writeLastResetDay(day: number): void {
    try {
        fs.writeFileSync(RESET_STATE_FILE, JSON.stringify({ lastResetDay: day }), "utf8");
    } catch (err) {
        console.error("Bingo: could not save reset state:", err);
    }
}

// Resets everyone if the bingo day changed since the last reset.
// Returns false only if the database reset failed (so the caller can retry).
async function resetIfNewDay(model: BingoModel): Promise<boolean> {
    const today = getBingoDayNumber();
    const lastDay = readLastResetDay();

    // First ever run: just remember today. Do not wipe progress in the middle of a day.
    if (lastDay === null) {
        writeLastResetDay(today);
        return true;
    }

    if (lastDay >= today) return true; // already reset today

    try {
        const count = await resetAcquiredBingoNumbers(model);
        writeLastResetDay(today);
        console.log(`Bingo: new day, reset acquiredBingoNumbers for ${count} row(s).`);
        return true;
    } catch (err) {
        console.error("Bingo: reset failed, will retry:", err);
        return false;
    }
}

// Starts the automatic daily reset:
//   - checks right away (catches up if the server was off at 07:00 Jakarta)
//   - then resets everyone at every 07:00 Jakarta
// Returns a function that stops it.
export function startDailyBingoReset(model: BingoModel): () => void {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = (delayMs: number) => {
        if (stopped) return;
        timer = setTimeout(run, delayMs);
    };

    const run = async () => {
        const ok = await resetIfNewDay(model);

        // Next check: shortly after the next day boundary, or soon if the database failed
        const untilNextDay = (getBingoDayNumber() + 1) * DAY_MS - Date.now() + 1000;
        schedule(ok ? untilNextDay : RETRY_MS);
    };

    void run();

    return () => {
        stopped = true;
        if (timer) clearTimeout(timer);
    };
}