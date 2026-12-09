#!/usr/bin/env node
/*
 * Bayshore traffic simulator
 * --------------------------
 * Fabricates the two traffic channels a real cabinet / MaxiTerminal setup uses,
 * so you can exercise a *copy* server without a game client:
 *
 *   terminal  -> UDP multicast to 225.0.0.1:50765, 116-byte header + protobuf
 *                Message + STM32 CRC-32, exactly like MaxiTerminal.exe.
 *                This channel is consumed by the game, not by Bayshore.
 *
 *   cabinet   -> HTTPS POST /method/* (load_user, create_car, load_car,
 *                update_car, save_game_result) against the game server.
 *
 *   capture   -> binds UDP 50765, decodes and CRC-checks terminal packets.
 *
 *   all       -> terminal loop + one cabinet session at the same time.
 *
 * Safety rails:
 *   - card chip IDs must start with SIM (override with --allow-any-chip)
 *   - a non-loopback --host needs --yes
 *   - nothing is sent to a remote host by default (127.0.0.1)
 *
 * Requires the repo's runtime dependency protobufjs. It reads src/wmmt/*.proto
 * directly, so `yarn build` is not needed for this script.
 *
 * Usage:
 *   node scripts/wmmt-sim.js terminal --dry-run
 *   node scripts/wmmt-sim.js terminal --interval 60
 *   node scripts/wmmt-sim.js cabinet --host 127.0.0.1 --port 9002
 *   node scripts/wmmt-sim.js cabinet --http --port 9002 --repeat 5
 *   node scripts/wmmt-sim.js capture --count 20
 *   node scripts/wmmt-sim.js all --seconds 10
 */

'use strict';

const dgram = require('dgram');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const protobuf = require('protobufjs');

const PROTO_PATH = path.join(__dirname, '..', 'src', 'wmmt', 'message.proto');

let PROTO_ROOT;
try {
    PROTO_ROOT = protobuf.loadSync(PROTO_PATH);
} catch (err) {
    console.error(`Could not load ${PROTO_PATH}: ${err.message}`);
    console.error('Make sure you run this from a checkout of the repo (src/wmmt must exist).');
    process.exit(2);
}

// MaxiTerminal's fixed 116-byte prefix (header.bin, bundled in the exe).
const HEADER_B64 =
    'AQSaABJqCgAQBBgAIAAoADAAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ABoCWgA=';
const DEFAULT_HEADER = Buffer.from(HEADER_B64, 'base64');

const HEADER_LEN = 116;
const METHOD_PORT = 9002;
const TERMINAL_PORT = 50765;
const TERMINAL_GROUP = '225.0.0.1';

const MESSAGE_TYPE = 'wm.protobuf.Message';

// ---------------------------------------------------------------------------
// CLI helpers
// ---------------------------------------------------------------------------

function arg(name, fallback) {
    const index = process.argv.indexOf(name);
    if (index === -1) return fallback;
    const value = process.argv[index + 1];
    if (value === undefined || value.startsWith('--')) return fallback;
    return value;
}

function flag(name) {
    return process.argv.includes(name);
}

function num(name, fallback) {
    const value = arg(name, undefined);
    if (value === undefined) return fallback;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
        console.error(`${name} expects a number, got "${value}"`);
        process.exit(2);
    }
    return parsed;
}

function isLoopback(host) {
    return (
        host === 'localhost' ||
        host === '::1' ||
        host === '[::1]' ||
        /^127\./.test(host)
    );
}

function isMulticastAddress(address) {
    const first = Number(String(address).split('.')[0]);
    return Number.isInteger(first) && first >= 224 && first <= 239;
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function nowSeconds() {
    return Math.floor(Date.now() / 1000);
}

function hexPreview(buffer, max = 64) {
    const slice = buffer.subarray(0, Math.min(buffer.length, max));
    return slice.toString('hex') + (buffer.length > max ? '...' : '');
}

// ---------------------------------------------------------------------------
// STM32 CRC-32 (poly 0x04C11DB7, init 0xFFFFFFFF, MSB-first, no final XOR)
// This is the same algorithm as MaxiTerminal's stm32-crc32.js.
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let crc = i << 24;
        for (let bit = 0; bit < 8; bit++) {
            crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
        }
        table[i] = crc >>> 0;
    }
    return table;
})();

function stm32Crc(buffer) {
    let crc = 0xffffffff;
    for (let i = 0; i < buffer.length; i++) {
        crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ buffer[i]) & 0xff]) >>> 0;
    }
    return crc >>> 0;
}

// ---------------------------------------------------------------------------
// Protobuf helpers
// ---------------------------------------------------------------------------

function lookup(typeName) {
    const type = PROTO_ROOT.lookupType(typeName);
    if (!type) throw new Error(`type ${typeName} is not in the proto`);
    return type;
}

function encode(typeName, object) {
    const type = lookup(typeName);
    return Buffer.from(type.encode(type.fromObject(object)).finish());
}

function decode(typeName, buffer) {
    const type = lookup(typeName);
    return type.toObject(type.decode(buffer), { defaults: false, longs: Number });
}

function enumName(enumNameValue, value) {
    const enumType = PROTO_ROOT.lookupEnum(enumNameValue);
    const name = enumType && enumType.valuesById[value];
    return name ? `${name}(${value})` : String(value);
}

function errorName(value) {
    return enumName('wm.protobuf.ErrorCode', value);
}

// ---------------------------------------------------------------------------
// Terminal (UDP multicast) packet construction
// ---------------------------------------------------------------------------

const TERMINAL_DEFAULTS = {
    pcbSerial: '280811990003',
    interval: 60,
    bigEvery: 50,
    softwareRevision: 40013,
    version: 100,
    year: 2026,
    month: 10,
    pluses: 6,
    releaseAt: 0,
    coinChute: 1,
    buycardCost: 15,
    gameCost: 3,
    continueCost: 2,
    fullcourseCost: 1,
    freeplay: 1,
    eventMode: 0,
    eventSerial: '000000000000',
    eventSerialEndAt: 1657827729, // hardcoded in MaxiTerminal
    timeZoneType: 36,
};

function terminalConfigFromArgs() {
    return {
        pcbSerial: arg('--pcb', TERMINAL_DEFAULTS.pcbSerial),
        interval: Math.max(1, num('--interval', TERMINAL_DEFAULTS.interval)),
        bigEvery: Math.max(1, num('--big-every', TERMINAL_DEFAULTS.bigEvery)),
        softwareRevision: num('--revision', TERMINAL_DEFAULTS.softwareRevision),
        version: num('--version', TERMINAL_DEFAULTS.version),
        year: num('--year', TERMINAL_DEFAULTS.year),
        month: num('--month', TERMINAL_DEFAULTS.month),
        pluses: num('--pluses', TERMINAL_DEFAULTS.pluses),
        releaseAt: num('--release-at', TERMINAL_DEFAULTS.releaseAt),
        coinChute: num('--coin-chute', TERMINAL_DEFAULTS.coinChute),
        buycardCost: num('--buycard-cost', TERMINAL_DEFAULTS.buycardCost),
        gameCost: num('--game-cost', TERMINAL_DEFAULTS.gameCost),
        continueCost: num('--continue-cost', TERMINAL_DEFAULTS.continueCost),
        fullcourseCost: num('--fullcourse-cost', TERMINAL_DEFAULTS.fullcourseCost),
        freeplay: num('--freeplay', TERMINAL_DEFAULTS.freeplay),
        eventMode: num('--event-mode', TERMINAL_DEFAULTS.eventMode),
        eventSerial: arg('--event-serial', TERMINAL_DEFAULTS.eventSerial),
        eventSerialEndAt: num('--event-serial-end-at', TERMINAL_DEFAULTS.eventSerialEndAt),
        timeZoneType: num('--time-zone', TERMINAL_DEFAULTS.timeZoneType),
    };
}

function terminalHeader() {
    const headerPath = arg('--header', undefined);
    if (!headerPath) return DEFAULT_HEADER;
    const data = fs.readFileSync(headerPath);
    if (data.length < 4) {
        console.error(`--header ${headerPath} is ${data.length} bytes, need at least 4`);
        process.exit(2);
    }
    return data;
}

function smallMessage(frameNumber, config) {
    return {
        heartBeat: {
            frameNumber,
            pcbSerial: config.pcbSerial,
            serverComm: 1,
        },
        batchSettingState: 0,
        information: {
            systemMode: 3,
            syncId: -1, // -1 = terminal
            attractMovieId: 0,
        },
        tournament: {
            isEnableTournament: false,
            isClearTournament: false,
        },
    };
}

function bigMessage(frameNumber, config, syncTime) {
    return {
        heartBeat: {
            frameNumber,
            pcbSerial: config.pcbSerial,
            serverComm: 1,
        },
        batchSettingState: 0,
        batchSetting: {
            coinChute: config.coinChute,
            buycardCost: config.buycardCost,
            gameCost: config.gameCost,
            continueCost: config.continueCost,
            fullcourseCost: config.fullcourseCost,
            freeplay: config.freeplay,
            eventMode: config.eventMode,
            eventModeDist: 0,
            closeType: 2,
            closeSun: 96,
            closeMon: 96,
            closeTue: 96,
            closeWed: 96,
            closeThu: 96,
            closeFri: 96,
            closeSat: 96,
            closeDay: 96,
            softwareRevision: config.softwareRevision,
            syncTime,
            eventModeCount: 1,
            timeZoneType: config.timeZoneType,
            timeDayLight: 0,
            eventModeSerial: config.eventSerial,
            eventModeSerialEndAt: config.eventSerialEndAt,
            eventModeSerialErrorcode: 0,
            eventMode_2on2: 0, // protobufjs keeps `_2` because of the digit
            wasTournamentScheduleSet: 0,
        },
        information: {
            systemMode: 3,
            syncId: -1,
            attractMovieId: 0,
        },
        tournament: {
            isEnableTournament: false,
            isClearTournament: false,
        },
        featureVersion: {
            version: config.version,
            year: config.year,
            month: config.month,
            pluses: config.pluses,
            releaseAt: config.releaseAt,
        },
    };
}

/**
 * Build one wire packet: header + Message + CRC-32.
 * The 16-bit length at header offset 2 counts header + payload (not the CRC),
 * the CRC is written little-endian then byte-swapped (so it goes out big-endian).
 */
function buildTerminalPacket({ header = DEFAULT_HEADER, frameNumber, config, isBig, syncTime }) {
    const message = isBig
        ? bigMessage(frameNumber, config, syncTime === undefined ? nowSeconds() : syncTime)
        : smallMessage(frameNumber, config);

    const payload = encode(MESSAGE_TYPE, message);
    const body = Buffer.concat([header, payload]);
    if (body.length > 0xffff) {
        throw new Error(`packet too large for the 16-bit length field: ${body.length}`);
    }
    body.writeUInt16LE(body.length, 2);

    const crc = Buffer.alloc(4);
    crc.writeUInt32LE(stm32Crc(body), 0);
    crc.swap32();

    return Buffer.concat([body, crc]);
}

/**
 * Decode one wire packet and verify its CRC. Used by `capture`.
 */
function parseTerminalPacket(buffer, headerLen = HEADER_LEN) {
    const result = { ok: false, reason: null };

    if (buffer.length < headerLen + 4) {
        result.reason = `packet is only ${buffer.length} bytes (need at least ${headerLen + 4})`;
        return result;
    }

    const declared = buffer.readUInt16LE(2);
    if (declared < headerLen || declared > buffer.length) {
        result.reason = `length field says ${declared}, buffer is ${buffer.length}`;
        return result;
    }

    const crcStored = buffer.readUInt32BE(declared);
    const crcCalc = stm32Crc(buffer.subarray(0, declared));

    result.totalLength = declared;
    result.payloadLength = declared - headerLen;
    result.crcStored = crcStored;
    result.crcCalc = crcCalc;
    result.crcOk = crcStored === crcCalc;
    result.trailingBytes = buffer.length - declared - 4;

    try {
        result.message = decode(MESSAGE_TYPE, buffer.subarray(headerLen, declared));
        result.ok = true;
    } catch (err) {
        result.reason = `protobuf decode failed: ${err.message}`;
    }

    return result;
}

function describeTerminalMessage(message) {
    const parts = [];
    if (message.heartBeat) {
        parts.push(`frame=${message.heartBeat.frameNumber}`);
        parts.push(`pcb=${message.heartBeat.pcbSerial}`);
    }
    if (message.batchSetting) {
        const b = message.batchSetting;
        parts.push(`freeplay=${b.freeplay}`);
        parts.push(`gameCost=${b.gameCost}`);
        parts.push(`rev=${b.softwareRevision}`);
        parts.push(`sync=${b.syncTime}`);
    }
    if (message.featureVersion) {
        const f = message.featureVersion;
        parts.push(`feature=${f.year}/${f.month}+${f.pluses}`);
    }
    return parts.join(' ');
}

// ---------------------------------------------------------------------------
// Terminal sender
// ---------------------------------------------------------------------------

function startTerminalLoop(config, overrides = {}) {
    const group = arg('--group', TERMINAL_GROUP);
    const port = num('--port', TERMINAL_PORT);
    const bindPort = num('--bind-port', port);
    const iface = arg('--iface', '0.0.0.0');
    const ttl = num('--ttl', 1);
    const frames = overrides.frames !== undefined ? overrides.frames : Math.max(0, num('--frames', 0));
    const syncTimeArg = arg('--sync-time', undefined);
    const quiet = overrides.quiet !== undefined ? overrides.quiet : flag('--quiet');
    const header = overrides.header || terminalHeader();

    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const state = { sent: 0, small: 0, big: 0, stopped: false, error: null };
    let frameNumber = 1; // incremented before every send, like MaxiTerminal

    const ready = new Promise((resolve, reject) => {
        socket.once('error', reject);
        socket.bind(bindPort, iface, () => {
            socket.removeListener('error', reject);
            try {
                socket.setBroadcast(true);
                socket.setMulticastTTL(ttl);
                if (isMulticastAddress(group)) {
                    try {
                        socket.addMembership(group, iface === '0.0.0.0' ? undefined : iface);
                    } catch (err) {
                        // Sending still works; membership only matters for receiving.
                        console.error(`[terminal] could not join ${group}: ${err.message}`);
                    }
                }
                resolve();
            } catch (err) {
                reject(err);
            }
        });
    });

    const sendOne = () =>
        new Promise((resolve, reject) => {
            frameNumber++;
            const isBig = frameNumber % config.bigEvery === 0;
            const packet = buildTerminalPacket({
                header,
                frameNumber,
                config,
                isBig,
                syncTime: syncTimeArg === undefined ? undefined : Number(syncTimeArg),
            });

            socket.send(packet, 0, packet.length, port, group, (err) => {
                if (err) return reject(err);
                state.sent++;
                if (isBig) state.big++;
                else state.small++;
                if (!quiet) {
                    console.log(
                        `[terminal] frame ${frameNumber} ${isBig ? 'big  ' : 'small'} ${String(
                            packet.length
                        ).padStart(3)}B crc=${packet.readUInt32BE(packet.length - 4).toString(16)}`
                    );
                }
                resolve();
            });
        });

    const done = (async () => {
        await ready;
        while (!state.stopped && (frames === 0 || state.sent < frames)) {
            await sendOne();
            if (frames !== 0 && state.sent >= frames) break;
            await sleep(config.interval);
        }
    })();

    return {
        state,
        group,
        port,
        stop() {
            state.stopped = true;
        },
        async close() {
            try {
                socket.close();
            } catch {
                /* already closed */
            }
        },
        done,
    };
}

async function terminalCommand() {
    const config = terminalConfigFromArgs();
    const header = terminalHeader();
    const frames = Math.max(0, num('--frames', 0));

    console.log(
        `[terminal] header=${header.length}B pcb=${config.pcbSerial} interval=${config.interval}ms ` +
            `bigEvery=${config.bigEvery} frames=${frames === 0 ? 'unlimited' : frames}`
    );

    if (flag('--dry-run')) {
        const count = frames === 0 ? 3 : frames;
        const syncTime = Number(arg('--sync-time', nowSeconds()));
        let frameNumber = 1;
        for (let i = 0; i < count; i++) {
            frameNumber++;
            const isBig = frameNumber % config.bigEvery === 0;
            const packet = buildTerminalPacket({ header, frameNumber, config, isBig, syncTime });
            console.log(
                `[dry-run] frame ${frameNumber} ${isBig ? 'big  ' : 'small'} ${packet.length}B ` +
                    `decoded: ${describeTerminalMessage(
                        decode(MESSAGE_TYPE, packet.subarray(header.length, packet.length - 4))
                    )}`
            );
            console.log(`[dry-run] hex ${packet.toString('hex')}`);
        }
        return;
    }

    const loop = startTerminalLoop(config, { header, frames });

    const onSignal = () => {
        console.log('\n[terminal] stopping ...');
        loop.stop();
    };
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);

    try {
        await loop.done;
    } catch (err) {
        console.error(`[terminal] ${err.message}`);
        process.exitCode = 1;
    } finally {
        process.removeListener('SIGINT', onSignal);
        process.removeListener('SIGTERM', onSignal);
        await loop.close();
        console.log(
            `[terminal] sent ${loop.state.sent} packets (${loop.state.small} small, ${loop.state.big} big) ` +
                `to ${loop.group}:${loop.port}`
        );
    }
}

// ---------------------------------------------------------------------------
// Capture (decode the multicast channel)
// ---------------------------------------------------------------------------

async function captureCommand() {
    const group = arg('--group', TERMINAL_GROUP);
    const port = num('--port', TERMINAL_PORT);
    const iface = arg('--iface', '0.0.0.0');
    const count = Math.max(0, num('--count', 0));
    const headerLen = num('--header-len', HEADER_LEN);
    const asJson = flag('--json');
    const join = !flag('--no-membership');

    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    let seen = 0;

    let finish;
    const done = new Promise((resolve) => {
        finish = resolve;
    });

    const closeSocket = () => {
        try {
            socket.close();
        } catch {
            /* not bound / already closed */
        }
        finish();
    };

    socket.on('error', (err) => {
        console.error(`[capture] socket error: ${err.message}`);
        process.exitCode = 1;
        closeSocket();
    });

    socket.on('message', (buffer, rinfo) => {
        seen++;
        const parsed = parseTerminalPacket(buffer, headerLen);

        if (asJson) {
            console.log(
                JSON.stringify({
                    index: seen,
                    from: `${rinfo.address}:${rinfo.port}`,
                    bytes: buffer.length,
                    crcOk: parsed.crcOk,
                    error: parsed.ok ? undefined : parsed.reason,
                    headerLength: headerLen,
                    payloadLength: parsed.payloadLength,
                    frameNumber: parsed.message && parsed.message.heartBeat
                        ? parsed.message.heartBeat.frameNumber
                        : undefined,
                    message: parsed.message,
                })
            );
        } else if (!parsed.ok) {
            console.log(
                `[capture] #${seen} ${buffer.length}B from ${rinfo.address}:${rinfo.port} ` +
                    `BAD: ${parsed.reason}`
            );
        } else {
            console.log(
                `[capture] #${seen} ${buffer.length}B from ${rinfo.address}:${rinfo.port} ` +
                    `crc=${parsed.crcOk ? 'ok' : 'BAD'} ${describeTerminalMessage(parsed.message)}`
            );
            if (!parsed.crcOk) {
                console.log(
                    `[capture]   stored=${parsed.crcStored.toString(16)} calculated=${parsed.crcCalc.toString(16)}`
                );
            }
        }

        if (count !== 0 && seen >= count) {
            closeSocket();
        }
    });

    socket.bind(port, iface, () => {
        socket.setBroadcast(true);
        const canJoin = join && isMulticastAddress(group);
        if (canJoin) {
            try {
                socket.addMembership(group, iface === '0.0.0.0' ? undefined : iface);
            } catch (err) {
                console.error(`[capture] could not join ${group}: ${err.message}`);
            }
        }
        console.log(
            `[capture] listening on ${iface}:${port}` +
                (canJoin ? ` (joined ${group})` : ' (no multicast membership)') +
                (count ? `, stopping after ${count} packets` : '')
        );
    });

    socket.once('close', () => finish());
    process.once('SIGINT', closeSocket);
    process.once('SIGTERM', closeSocket);

    await done;

    console.log(`[capture] received ${seen} packet(s)`);
}

// ---------------------------------------------------------------------------
// Cabinet (HTTPS /method/* client)
// ---------------------------------------------------------------------------

const METHODS = {
    ask_access_code: { request: 'AskAccessCodeRequest', response: 'AskAccessCodeResponse' },
    load_user: { request: 'LoadUserRequest', response: 'LoadUserResponse' },
    create_car: { request: 'CreateCarRequest', response: 'CreateCarResponse' },
    load_car: { request: 'LoadCarRequest', response: 'LoadCarResponse' },
    update_car: { request: 'UpdateCarRequest', response: 'UpdateCarResponse' },
    save_game_result: { request: 'SaveGameResultRequest', response: 'SaveGameResultResponse' },
};

function cabinetConfigFromArgs() {
    const host = arg('--host', '127.0.0.1');
    const protocolFlag = arg('--protocol', undefined);
    const protocol = flag('--http') ? 'http' : protocolFlag || 'auto';
    if (!['auto', 'http', 'https'].includes(protocol)) {
        console.error(`--protocol expects auto, http or https, got "${protocol}"`);
        process.exit(2);
    }
    const chip = arg('--chip', 'SIMC0FFEE1234ABCD5678');

    return {
        host,
        // `all` runs both channels at once, so the cabinet side has its own flag.
        port: num('--method-port', num('--port', METHOD_PORT)),
        protocol,
        chip,
        accessCode: arg('--access-code', '123456789012'),
        name: arg('--name', 'SIM CAR'),
        carId: num('--car-id', 0),
        course: num('--course', 0),
        time: num('--time', 172000),
        repeat: Math.max(1, num('--repeat', 1)),
        delay: Math.max(0, num('--delay', 0)),
        timeout: Math.max(1000, num('--timeout', 15000)),
        strictTls: flag('--strict-tls'),
        verbose: flag('--verbose'),
        allowAnyChip: flag('--allow-any-chip'),
        confirmed: flag('--yes'),
    };
}

function checkCabinetSafety(config) {
    if (!/^SIM/i.test(config.chip) && !config.allowAnyChip) {
        console.error(
            `Refusing to use chip "${config.chip}": simulator cards must start with SIM.\n` +
                'Pass --allow-any-chip if you really mean to touch another card.'
        );
        process.exit(2);
    }

    // users.ts blanks any card whose ID contains 10+ consecutive zeros (it treats
    // those as blank card.ini / vanilla TP data), so the session always fails.
    if (/0{10,}/.test(config.chip) && !config.allowAnyChip) {
        console.error(
            `Refusing to use chip "${config.chip}": the server blanks card IDs containing ` +
                '10 or more consecutive zeros, so load_user always fails.\n' +
                'Use a chip ID like SIMC0FFEE1234ABCD5678, or pass --allow-any-chip to try anyway.'
        );
        process.exit(2);
    }

    if (!isLoopback(config.host) && !config.confirmed) {
        console.error(
            `Refusing to talk to non-loopback host "${config.host}" without --yes.\n` +
                'This script writes rows (users, cars, time attack records) to the target server.'
        );
        process.exit(2);
    }
}

function postJson(config, protocol, urlPath, payload) {
    return new Promise((resolve, reject) => {
        const transport = protocol === 'https' ? https : http;
        const options = {
            host: config.host,
            port: config.port,
            path: urlPath,
            method: 'POST',
            agent: false,
            headers: {
                'Content-Type': 'application/x-protobuf',
                'Content-Length': payload.length,
                'User-Agent': 'BayshoreTrafficSim/1.0',
            },
        };
        if (protocol === 'https') {
            options.rejectUnauthorized = config.strictTls;
        }

        const req = transport.request(options, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () =>
                resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) })
            );
        });

        req.setTimeout(config.timeout, () => req.destroy(new Error(`timeout after ${config.timeout}ms`)));
        req.on('error', reject);
        req.end(payload);
    });
}

/**
 * The game server is HTTPS-only, but a local copy may be behind a TLS terminator
 * (or plain HTTP). In "auto" mode try HTTPS first, then fall back to HTTP once,
 * and remember what worked for the rest of the run.
 */
async function postJsonAuto(config, urlPath, payload) {
    if (config.protocol !== 'auto') {
        try {
            return await postJson(config, config.protocol, urlPath, payload);
        } catch (err) {
            throw new Error(explainTransport(err, config, config.protocol.toUpperCase()));
        }
    }

    try {
        const res = await postJson(config, 'https', urlPath, payload);
        config.protocol = 'https';
        return res;
    } catch (httpsErr) {
        // A rejected certificate is a real configuration problem, not a protocol
        // mismatch: do not silently downgrade to plain HTTP.
        if (config.strictTls || isTlsVerificationError(httpsErr)) {
            throw new Error(explainTransport(httpsErr, config, 'HTTPS'));
        }
        try {
            const res = await postJson(config, 'http', urlPath, payload);
            config.protocol = 'http';
            console.log('[cabinet] server answered over plain HTTP, continuing with --http semantics');
            return res;
        } catch (httpErr) {
            // Report the HTTPS failure: that is what a stock server expects.
            const err = new Error(explainTransport(httpsErr, config, 'HTTPS'));
            err.cause = httpsErr;
            throw err;
        }
    }
}

function isTlsVerificationError(err) {
    return (
        /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|DEPTH_ZERO/.test(err.code || '') ||
        /certificate/i.test(err.message || '')
    );
}

function cabinetTarget(config) {
    const scheme = config.protocol === 'auto' ? 'auto (https first)' : config.protocol;
    return `${scheme} -> ${config.host}:${config.port}`;
}

function explainTransport(err, config, protocol) {    const target = `${config.host}:${config.port}`;
    switch (err.code) {
        case 'ECONNREFUSED':
            return (
                `nothing is listening on ${target} (${protocol}). Is the server running, and is ` +
                'SERVICE_PORT the game port? (9002 by default)'
            );
        case 'ECONNRESET':
        case 'EPROTO':
        case 'ERR_SSL_WRONG_VERSION_NUMBER':
            if (protocol === 'HTTP') {
                return (
                    `${target} did not answer plain HTTP (${err.code}); this port looks HTTPS-only. ` +
                    'Drop --http (the default auto mode tries HTTPS first).'
                );
            }
            return (
                `${target} did not answer HTTPS (${err.code}); it may be plain HTTP. ` +
                'Pass --http, or leave the default auto mode.'
            );
        case 'ENOTFOUND':
        case 'EAI_AGAIN':
            return `could not resolve host "${config.host}".`;
        case 'ETIMEDOUT':
            return `timed out connecting to ${target} (${protocol}); check the firewall.`;
        default:
            return `${protocol} request to ${target} failed: ${err.message}`;
    }
}

async function callMethod(config, name, body) {
    const meta = METHODS[name];
    if (!meta) throw new Error(`unknown method ${name}`);

    const payload = encode(meta.request, body);
    const res = await postJsonAuto(config, `/method/${name}`, payload);

    if (res.status !== 200) {
        const guard = res.headers['x-bayshore-guard'];
        let hint = '';
        if (res.status === 403 && guard) hint = ` (session guard: ${guard})`;
        if (res.status === 429) hint = ' (rate limited; add --delay between sessions)';
        throw new Error(
            `/method/${name} -> HTTP ${res.status}${hint}, body ${hexPreview(res.body)}`
        );
    }

    // This server answers unknown paths with 200 and an empty body, so an empty
    // response means "route not implemented" rather than a decode failure.
    if (res.body.length === 0) {
        return { status: res.status, headers: res.headers, implemented: false };
    }

    let decoded = null;
    let decodeError = null;
    try {
        decoded = decode(meta.response, res.body);
    } catch (err) {
        decodeError = err.message;
    }

    if (config.verbose && decoded) {
        console.log(`[cabinet]   ${name} response: ${JSON.stringify(decoded)}`);
    }

    return {
        status: res.status,
        headers: res.headers,
        decoded,
        decodeError,
        implemented: true,
        bytes: res.body.length,
    };
}

/**
 * Call a route that the server may not implement (several /method handlers are
 * commented out upstream). Returns null when the route is missing.
 */
async function callOptionalMethod(config, name, body) {
    const result = await callMethod(config, name, body);
    if (!result.implemented) return null;
    requireSuccess(name, result);
    return result;
}

function requireSuccess(name, result) {
    if (!result.implemented) {
        throw new Error(`/method/${name}: route is not implemented on this server (empty 200)`);
    }
    if (!result.decoded) {
        throw new Error(`/method/${name}: could not decode response (${result.decodeError})`);
    }
    const error = result.decoded.error;
    if (error !== undefined && error !== 0) {
        throw new Error(`/method/${name}: server returned ${errorName(error)}`);
    }
}

function fullCar(carId, name, model = 8) {
    return {
        carId,
        name,
        regionId: 1,
        manufacturer: 0,
        model,
        visualModel: model,
        defaultColor: 1,
        customColor: 0,
        wheel: 0,
        wheelColor: 0,
        aero: 0,
        bonnet: 0,
        wing: 0,
        mirror: 0,
        neon: 0,
        trunk: 0,
        plate: 0,
        plateColor: 0,
        plateNumber: 0,
        tunePower: 5, // keep away from 17/10: those trigger ticket/scratch paths
        tuneHandling: 5,
        title: 'SIM',
        level: 1,
        windowStickerFont: 0,
        windowStickerString: '',
        windowDecoration: 0,
        rivalMarker: 0,
        lastPlayedAt: 0,
        aura: 0,
        auraMotif: 0,
        ghostLevel: 1,
        country: 'IDN',
        searchCode: '',
        customFrame: 0,
    };
}

function sectionTimes(total) {
    const part = Math.floor(total / 4);
    return {
        section_1Time: part,
        section_2Time: part,
        section_3Time: part,
        section_4Time: total - part * 3,
    };
}

async function cabinetSession(config, sessionIndex) {
    const tag = config.repeat > 1 ? ` [${sessionIndex + 1}/${config.repeat}]` : '';
    const cardChipId = config.chip;
    const accessCode = config.accessCode;

    // 1. A cabinet asks for the card's access code before anything else. Upstream
    //    has this handler commented out, so treat a missing route as "skip".
    const ask = await callOptionalMethod(config, 'ask_access_code', { cardChipId });
    if (ask) {
        console.log(`[cabinet]${tag} ask_access_code -> 200 ${errorName(ask.decoded.error)}`);
    } else {
        console.log(`[cabinet]${tag} ask_access_code -> not implemented, skipping`);
    }

    // 2. Load (or create) the user behind the card.
    const loadUser = await callMethod(config, 'load_user', {
        cardChipId,
        accessCode,
        cardTypeCode: 1,
        cardRegionCode: 1,
        romVersion: 12056,
        maxCars: 100,
        createUser: true,
    });
    requireSuccess('load_user', loadUser);

    const user = loadUser.decoded;
    const owned = Array.isArray(user.cars) ? user.cars : [];
    let userId = user.userId;
    console.log(
        `[cabinet]${tag} load_user -> 200 userId=${userId === undefined ? '(new)' : userId} ` +
            `cars=${user.numOfOwnedCars}` +
            (owned.length ? ` firstCar=${owned[0].carId}` : '')
    );

    // 3. Pick a car; create one if the card has none (or --car-id was forced).
    let carId = config.carId || (owned.length ? owned[0].carId : 0);

    if (!carId) {
        const create = await callMethod(config, 'create_car', {
            cardChipId,
            accessCode,
            cardTypeCode: 1,
            cardRegionCode: 1,
            car: fullCar(0, config.name),
            transmission: false,
            timestamp: nowSeconds(),
        });
        requireSuccess('create_car', create);
        carId = create.decoded.carId;
        if (userId === undefined) userId = create.decoded.userId;
        console.log(`[cabinet]${tag} create_car -> 200 carId=${carId}`);
    } else {
        console.log(`[cabinet]${tag} reusing carId=${carId}`);
    }

    // 4. Loading the car is what authorises later writes for this IP/card.
    const loadCar = await callMethod(config, 'load_car', { carId });
    requireSuccess('load_car', loadCar);
    const loadedModel =
        loadCar.decoded.car && loadCar.decoded.car.model ? loadCar.decoded.car.model : 8;
    console.log(`[cabinet]${tag} load_car -> 200 model=${loadedModel}`);

    // 5. Save the car (dress-up / terminal update path).
    const update = await callMethod(config, 'update_car', {
        carId,
        car: fullCar(carId, config.name, loadedModel),
        timestamp: nowSeconds(),
    });
    requireSuccess('update_car', update);
    console.log(`[cabinet]${tag} update_car -> 200`);

    // 6. Save a Time Attack result.
    const playCount = Math.max(1, sessionIndex + 1);
    const save = await callMethod(config, 'save_game_result', {
        carId,
        gameMode: 2, // MODE_TIME_ATTACK
        playedAt: nowSeconds(),
        playCount,
        retired: false,
        timeup: false,
        odometer: 1000 + playCount * 100,
        car: fullCar(carId, config.name, loadedModel),
        taResult: {
            time: config.time,
            course: config.course,
            isMorning: false,
            ...sectionTimes(config.time),
        },
    });
    requireSuccess('save_game_result', save);
    console.log(
        `[cabinet]${tag} save_game_result -> 200 course=${config.course} ` +
            `time=${config.time}ms (${(config.time / 1000).toFixed(3)}s)`
    );

    return { userId, carId };
}

async function cabinetCommand() {
    const config = cabinetConfigFromArgs();
    checkCabinetSafety(config);

    console.log(
        `[cabinet] ${cabinetTarget(config)} chip=${config.chip} ` +
            `accessCode=${config.accessCode} car=${config.carId || 'auto'} repeat=${config.repeat}`
    );

    let last = null;
    for (let i = 0; i < config.repeat; i++) {
        last = await cabinetSession(config, i);
        if (i + 1 < config.repeat && config.delay) await sleep(config.delay);
    }

    console.log(
        `[cabinet] done: userId=${last.userId} carId=${last.carId}. ` +
            `Rows are tagged with chipId "${config.chip}" for cleanup.`
    );
}

// ---------------------------------------------------------------------------
// all: terminal loop + one cabinet session
// ---------------------------------------------------------------------------

async function allCommand() {
    const terminalConfig = terminalConfigFromArgs();
    const cabinetConfig = cabinetConfigFromArgs();
    checkCabinetSafety(cabinetConfig);

    const seconds = Math.max(1, num('--seconds', 10));
    const frames = Math.max(1, Math.ceil((seconds * 1000) / terminalConfig.interval));
    const header = terminalHeader();

    console.log(
        `[all] terminal for ${frames} frames (~${seconds}s), then one cabinet session against ` +
            cabinetTarget(cabinetConfig)
    );

    const loop = startTerminalLoop(terminalConfig, {
        frames,
        header,
        quiet: flag('--quiet'),
    });

    const onSignal = () => loop.stop();
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);

    try {
        await Promise.all([cabinetCommand(), loop.done]);
    } finally {
        loop.stop();
        process.removeListener('SIGINT', onSignal);
        process.removeListener('SIGTERM', onSignal);
        await loop.close();
        console.log(`[all] terminal sent ${loop.state.sent} packets`);
    }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

function usage() {
    console.log(`Bayshore traffic simulator

Usage: node scripts/wmmt-sim.js <command> [options]

Commands:
  terminal   Send MaxiTerminal-style UDP multicast packets (225.0.0.1:50765)
  cabinet    POST /method/* to the game server (HTTPS by default)
  capture    Listen for terminal packets, verify CRC and decode them
  all        Run the terminal loop and one cabinet session together

Terminal options:
  --dry-run            Build and print packets without sending
  --frames N           Stop after N packets (0 = forever, default 0)
  --interval MS        Milliseconds between packets (default 60)
  --big-every N        Send the big packet every N frames (default 50)
  --group IP           Multicast group (default 225.0.0.1)
  --port P             Destination/listen port (default 50765)
  --bind-port P        Local source port (default: same as --port; 0 = any)
  --iface IP           Bind address (default 0.0.0.0)
  --ttl N              Multicast TTL (default 1)
  --header FILE        Use a different 116-byte header.bin
  --pcb SERIAL         PCB serial in the heartbeat (default 280811990003)
  --revision N         softwareRevision (default 40013)
  --version/--year/--month/--pluses N
  --coin-chute/--buycard-cost/--game-cost/--continue-cost/--fullcourse-cost N
  --freeplay 0|1       freeplay flag (default 1)
  --event-mode N       event mode id (default 0)
  --event-serial S     12-char event serial (default 000000000000)
  --event-serial-end-at EPOCH
  --time-zone N        timeZoneType (default 36)
  --sync-time EPOCH    Pin syncTime instead of using the current time
  --quiet              Only print the final summary

Cabinet options:
  --host H             Server host (default 127.0.0.1; non-loopback needs --yes)
  --port P             Game port (default 9002)
  --method-port P      Game port for the "all" command (overrides --port)
  --http               Force HTTP (default is auto: HTTPS, then HTTP)
  --protocol P         auto, https or http (default auto)
  --strict-tls         Validate the server certificate
  --timeout MS         Per-request timeout (default 15000)
  --chip ID            Card chip ID, must start with SIM and have no 10+ zero run
  --access-code CODE   Card access code (default 123456789012)
  --name NAME          Car name for new cars (default "SIM CAR")
  --car-id N           Reuse an existing car instead of creating one
  --course N           Time attack course (default 0)
  --time MS            Time attack time in ms (default 172000)
  --repeat N           Run N sessions (default 1)
  --delay MS           Pause between sessions
  --verbose            Dump full decoded responses

  ask_access_code is skipped automatically on servers where that route is
  disabled (this one answers unknown paths with an empty 200).

Capture options:
  --count N            Stop after N packets
  --json               One JSON object per packet
  --no-membership      Do not join the multicast group (unicast tests)

all options:
  --seconds N          How long to keep sending terminal packets (default 10)
  --method-port P      Game server port (terminal still uses --port)

Safety:
  --yes                Required for a non-loopback --host
  --allow-any-chip     Allow any chip ID (bypasses both card checks)
`);
}

async function main() {
    const command = process.argv[2];

    if (!command || command === '--help' || command === '-h' || command === 'help') {
        usage();
        return;
    }

    switch (command) {
        case 'terminal':
            await terminalCommand();
            break;
        case 'cabinet':
            await cabinetCommand();
            break;
        case 'capture':
            await captureCommand();
            break;
        case 'all':
            await allCommand();
            break;
        default:
            console.error(`Unknown command "${command}".`);
            usage();
            process.exitCode = 2;
    }
}

if (require.main === module) {
    main().catch((err) => {
        console.error(`[error] ${err.message}`);
        process.exitCode = 1;
    });
}

module.exports = {
    DEFAULT_HEADER,
    HEADER_LEN,
    stm32Crc,
    buildTerminalPacket,
    parseTerminalPacket,
    smallMessage,
    bigMessage,
    describeTerminalMessage,
    encode,
    decode,
    fullCar,
};
