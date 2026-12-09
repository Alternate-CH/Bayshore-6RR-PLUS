import express from 'express';
import session from 'express-session';
import path from 'path';
import fs from 'fs';
import { spawn, spawnSync, ChildProcess } from 'child_process';
import { PrismaClient } from '@prisma/client';
import * as dotenv from 'dotenv';
import { getClientIp, trackUserIp } from './util/common';

dotenv.config({ path: path.join(__dirname, '../.env') });

const requestIp = require('request-ip');

// Enable automatic BigInt serialization for JSON (Prisma returns BigInt for fields like stLoseBits)
(BigInt.prototype as any).toJSON = function () {
    return this.toString();
};

const prisma = new PrismaClient();
const app = express();
const WEB_PORT = process.env.WEB_PORT ? parseInt(process.env.WEB_PORT) : 3000;

// --- Game server auto-start / auto-restart settings ---
const AUTO_START_GAME_SERVER = true;     // start the 6RR & 6RR+ server as soon as this panel starts
const AUTO_START_5DXP_SERVER = false;    // start the 5DX+ server as soon as this panel starts (false = start it from the panel)
const AUTO_RESTART_GAME_SERVER = true;   // restart the main server if it stops by itself (crash/error)
const RESTART_DELAY_MS = 5000;           // wait 5 seconds before restarting

// --- Nameplate limits (0 = default) ---
const MAX_NAMEPLATE = 276;               // highest nameplate ID
const MAX_NAMEPLATE_VARIATION = 255;     // highest variation (nameplateColor) value

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(requestIp.mw());

// Express session setup
app.use(
    session({
        secret: process.env.SESSION_SECRET || 'bayshore-secret-key-198237',
        resave: false,
        saveUninitialized: false,
        cookie: { maxAge: 24 * 60 * 60 * 1000 }
    })
);

// Serve static HTML/CSS/JS
app.use(express.static(path.join(__dirname, '../public')));

declare module 'express-session' {
    interface SessionData {
        user?: {
            id: number;
            chipId: string;
            accessCode: string;
            role: 'admin' | 'user';
        };
    }
}

// --- Game servers ---
// The panel can run two separate servers. Each one is its own process with its own logs,
// and each one can be started and stopped without touching the other:
//   6rr  = 6RR & 6RR+  (this folder, ports from ./.env)
//   5dxp = 5DX+        (./5dxp folder, ports from ./5dxp/.env)
const ROOT_DIR = path.join(__dirname, '..');

interface GameServer {
    id: string;
    label: string;                        // name shown in the panel
    short: string;                        // short name for the top badge
    cwd: string;                          // folder the server is started in
    script: string;                       // file / folder started with node (relative to cwd)
    requiredFile: string;                 // must exist, or the server cannot start
    envFile: string | null;               // .env file whose values are given to the server
    autoStart: boolean;
    process: ChildProcess | null;
    logs: string[];
    restartTimer: NodeJS.Timeout | null;
    stoppedByUser: WeakSet<ChildProcess>; // stopped on purpose: these are not restarted
}

const gameServers: Record<string, GameServer> = {
    '6rr': {
        id: '6rr',
        label: '6RR & 6RR+',
        short: '6RR+',
        cwd: ROOT_DIR,
        script: 'Start_Server_Fix.js',    // same supervisor as start.bat
        requiredFile: 'Start_Server_Fix.js',
        envFile: null,                    // the server reads ./.env by itself
        autoStart: AUTO_START_GAME_SERVER,
        process: null,
        logs: [],
        restartTimer: null,
        stoppedByUser: new WeakSet<ChildProcess>(),
    },
    '5dxp': {
        id: '5dxp',
        label: '5DX+',
        short: '5DX+',
        cwd: path.join(ROOT_DIR, '5dxp'),
        script: 'dist',                   // node dist (same as 5dxp/start.bat)
        requiredFile: path.join('dist', 'index.js'),
        envFile: path.join(ROOT_DIR, '5dxp', '.env'),
        autoStart: AUTO_START_5DXP_SERVER,
        process: null,
        logs: [],
        restartTimer: null,
        stoppedByUser: new WeakSet<ChildProcess>(),
    },
};

function appendLog(server: GameServer, line: string) {
    const formatted = `[${new Date().toLocaleTimeString()}] ${line}`;
    server.logs.push(formatted);
    if (server.logs.length > 300) server.logs.shift();
}

function isServerRunning(server: GameServer): boolean {
    return server.process !== null;
}

// Read a .env file into an object (KEY=VALUE per line). Used so each server gets its own ports.
function readEnvFile(file: string): Record<string, string> {
    const values: Record<string, string> = {};
    try {
        for (const rawLine of fs.readFileSync(file, 'utf-8').split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line || line.startsWith('#')) continue;
            const eq = line.indexOf('=');
            if (eq <= 0) continue;
            const key = line.slice(0, eq).trim();
            let value = line.slice(eq + 1).trim();
            if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
                value = value.slice(1, -1);
            }
            values[key] = value;
        }
    } catch {
        // No .env file: the server uses its own defaults
    }
    return values;
}

// Called when a server process ends. Restarts it unless it was stopped on purpose.
function handleServerEnded(server: GameServer, child: ChildProcess) {
    if (server.process === child) {
        server.process = null;
    }

    // Stopped from the panel / on shutdown: do not restart
    if (server.stoppedByUser.has(child)) return;

    if (!AUTO_RESTART_GAME_SERVER || server.restartTimer) return;

    appendLog(server, `Server stopped unexpectedly. Restarting in ${RESTART_DELAY_MS / 1000} seconds...`);

    server.restartTimer = setTimeout(() => {
        server.restartTimer = null;
        if (!isServerRunning(server)) {
            try {
                startServer(server);
            } catch (err: any) {
                appendLog(server, `[ERROR] ${err.message}`);
            }
        }
    }, RESTART_DELAY_MS);
}

// Start one server. Throws an error with the reason if it cannot be started.
function startServer(server: GameServer): ChildProcess {
    // A start (manual or automatic) cancels any pending restart
    if (server.restartTimer) {
        clearTimeout(server.restartTimer);
        server.restartTimer = null;
    }

    if (!fs.existsSync(path.join(server.cwd, server.requiredFile))) {
        throw new Error(`${server.label} server cannot start: ${path.join(server.cwd, server.requiredFile)} was not found. Build the ${server.label} server first.`);
    }

    appendLog(server, `Starting ${server.label} server (node ${server.script})...`);

    const child = spawn(process.execPath, [server.script], {
        cwd: server.cwd,
        // Values from the server's own .env win over anything inherited from the panel
        env: { ...process.env, ...(server.envFile ? readEnvFile(server.envFile) : {}) },
        stdio: 'pipe',
    });

    server.process = child;

    child.stdout?.on('data', (data) => {
        appendLog(server, data.toString().trim());
    });

    child.stderr?.on('data', (data) => {
        appendLog(server, `[ERROR] ${data.toString().trim()}`);
    });

    child.on('error', (err) => {
        appendLog(server, `[ERROR] Could not run the server process: ${err.message}`);
        handleServerEnded(server, child);
    });

    child.on('exit', (code) => {
        appendLog(server, `Server process exited with code ${code}`);
        handleServerEnded(server, child);
    });

    return child;
}

// Stop one server and its child process tree on purpose.
function stopServer(server: GameServer) {
    if (server.restartTimer) {
        clearTimeout(server.restartTimer);
        server.restartTimer = null;
        appendLog(server, 'Pending restart cancelled.');
    }

    const child = server.process;
    if (!child) return;

    server.stoppedByUser.add(child);
    server.process = null;

    if (child.pid) {
        spawn('taskkill', ['/pid', child.pid.toString(), '/f', '/t']);
    }
}

// Stop every server right now (used when this panel exits), so an old copy
// is not left behind holding the game ports.
function killAllServersNow() {
    for (const server of Object.values(gameServers)) {
        if (server.restartTimer) {
            clearTimeout(server.restartTimer);
            server.restartTimer = null;
        }

        const child = server.process;
        if (child) {
            server.stoppedByUser.add(child);
            if (child.pid) {
                spawnSync('taskkill', ['/pid', child.pid.toString(), '/f', '/t']);
            }
        }
    }
}

// Status of one server, as sent to the web page
function serverStatus(server: GameServer, includeLogs: boolean) {
    const ports = readEnvFile(server.envFile || path.join(ROOT_DIR, '.env'));
    const running = isServerRunning(server);
    return {
        id: server.id,
        label: server.label,
        short: server.short,
        ports: [ports.ALLNET_PORT, ports.MUCHA_PORT, ports.SERVICE_PORT].filter(Boolean).join(', '),
        running,
        restarting: server.restartTimer !== null,
        pid: running ? server.process?.pid : null,
        logs: includeLogs ? server.logs.slice(-50) : [],
    };
}

// Online session tracking: sessionId -> { lastSeen, chipId }
const ONLINE_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes idle = offline
const activeSessions = new Map<string, { lastSeen: number; chipId: string }>();

function pruneOfflineSessions() {
    const cutoff = Date.now() - ONLINE_TIMEOUT_MS;
    for (const [sid, info] of activeSessions) {
        if (info.lastSeen < cutoff) activeSessions.delete(sid);
    }
}

// Authentication middleware
function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
    if (req.session && req.session.user) {
        // Bump last-seen timestamp on every authenticated request
        activeSessions.set(req.sessionID, { lastSeen: Date.now(), chipId: req.session.user.chipId });
        return next();
    }
    return res.status(401).json({ error: 'Unauthorized. Please login first.' });
}

// Admin-only middleware
function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
    if (req.session?.user?.role === 'admin') {
        return next();
    }
    return res.status(403).json({ error: 'Forbidden: Admin access required.' });
}

// Allowed admin credentials
const ADMIN_CHIP_ID = process.env.ADMIN_CHIP_ID || 'F8ED5B883354ABC23CEE58BF0E52B240';
const ADMIN_ACCESS_CODE = process.env.ADMIN_ACCESS_CODE || '90600475129832011972';

// --- Auth Routes ---
app.post('/api/login', async (req, res) => {
    try {
        const { chipId, accessCode, mode } = req.body;
        if (!chipId || !accessCode) {
            return res.status(400).json({ error: 'Both Chip ID and Access Code are required.' });
        }

        const trimmedChip = chipId.trim();
        const clientIp = getClientIp(req);
        const trimmedCode = accessCode.trim();

        if (mode === 'admin') {
            // Admin mode validation
            if (trimmedChip !== ADMIN_CHIP_ID || trimmedCode !== ADMIN_ACCESS_CODE) {
                return res.status(401).json({ error: 'Unauthorized: Invalid Admin credentials.' });
            }

            let adminUser = await prisma.user.findFirst({
                where: { chipId: trimmedChip, accessCode: trimmedCode }
            });

            if (!adminUser) {
                adminUser = await prisma.user.create({
                    data: {
                        chipId: trimmedChip,
                        accessCode: trimmedCode,
                        ipAddress: clientIp || null,
                        ipHistory: clientIp ? [clientIp] : [],
                        tutorials: [true, true, true]
                    }
                });
            } else if (clientIp) {
                await trackUserIp(prisma, adminUser, clientIp);
            }

            req.session.user = {
                id: adminUser.id,
                chipId: adminUser.chipId,
                accessCode: adminUser.accessCode,
                role: 'admin'
            };

            return res.json({ success: true, user: req.session.user });
        } else {
            // User mode: authenticates any registered player card
            const user = await prisma.user.findFirst({
                where: { chipId: trimmedChip, accessCode: trimmedCode }
            });

            if (!user) {
                return res.status(401).json({ error: 'Card not found. Please verify your Chip ID and Access Code.' });
            }

            // Record latest IP address and history to keep tracking up-to-date even if user was banned
            if (clientIp) {
                await trackUserIp(prisma, user, clientIp);
            }

            if (user.userBanned) {
                return res.status(403).json({ error: 'THIS CARD HAS BEEN BANNED FROM THE SERVER.' });
            }

            req.session.user = {
                id: user.id,
                chipId: user.chipId,
                accessCode: user.accessCode,
                role: 'user'
            };

            return res.json({ success: true, user: req.session.user });
        }
    } catch (err: any) {
        return res.status(500).json({ error: err.message || 'Login error' });
    }
});

// Admin-only list of all registered users (including ban status and IP addresses)
app.get('/api/admin/users', requireAdmin, async (req, res) => {
    try {
        const users = await prisma.user.findMany({
            select: {
                id: true,
                chipId: true,
                accessCode: true,
                userBanned: true,
                ipAddress: true,
                ipHistory: true,
                cars: {
                    select: {
                        carId: true,
                        name: true,
                        title: true,
                        level: true,
                        tunePower: true,
                        tuneHandling: true,
                        odometer: true
                    }
                }
            },
            orderBy: { id: 'asc' }
        });

        // Collect all IP addresses (current and past history) belonging to banned accounts
        const bannedIps = new Set<string>();
        for (const u of users) {
            if (u.userBanned) {
                if (u.ipAddress) bannedIps.add(u.ipAddress);
                if (Array.isArray(u.ipHistory)) {
                    u.ipHistory.forEach(ip => {
                        if (ip) bannedIps.add(ip);
                    });
                }
            }
        }

        res.json({ success: true, users, bannedIps: Array.from(bannedIps) });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// Admin-only toggle user banned status
app.post('/api/admin/user/toggle-ban', requireAdmin, async (req, res) => {
    try {
        const { userId, banned } = req.body;
        if (userId === undefined) {
            return res.status(400).json({ error: 'User ID is required.' });
        }

        const updated = await prisma.user.update({
            where: { id: parseInt(userId) },
            data: { userBanned: Boolean(banned) }
        });

        res.json({ success: true, userBanned: updated.userBanned });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// Admin-only toggle ban status for all users sharing a specific IP address (checks current IP or IP history)
app.post('/api/admin/user/toggle-ban-by-ip', requireAdmin, async (req, res) => {
    try {
        const { ipAddress, banned } = req.body;
        if (!ipAddress || typeof ipAddress !== 'string' || !ipAddress.trim()) {
            return res.status(400).json({ error: 'Valid IP address is required.' });
        }

        const targetIp = ipAddress.trim();
        const updated = await prisma.user.updateMany({
            where: {
                OR: [
                    { ipAddress: targetIp },
                    { ipHistory: { has: targetIp } }
                ]
            },
            data: { userBanned: Boolean(banned) }
        });

        appendLog(gameServers['6rr'], `Admin ${banned ? 'banned' : 'unbanned'} ${updated.count} card(s) matching IP ${targetIp}.`);
        res.json({ success: true, count: updated.count, banned: Boolean(banned), ipAddress: targetIp });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// Admin-only (for testing): clear bingo progress and reset the "bingo day" marker,
// for one car (carId) or for every car (no carId). The next battle then starts a fresh bingo day.
app.post('/api/admin/bingo/reset', requireAdmin, async (req, res) => {
    try {
        const { carId } = req.body;
        const where: { carId?: number } = {};
        let label = 'all cars';

        if (carId !== undefined && carId !== null && String(carId).trim() !== '') {
            const parsedCarId = Number.parseInt(String(carId), 10);
            if (!Number.isInteger(parsedCarId) || parsedCarId < 1) {
                return res.status(400).json({ error: 'Car ID must be a whole number of 1 or greater (or leave it empty for all cars).' });
            }
            where.carId = parsedCarId;
            label = `car ${parsedCarId}`;
        }

        const result = await prisma.car.updateMany({
            where,
            data: { acquiredBingoNumbers: [], bingoDay: 0 }
        });

        appendLog(gameServers['6rr'], `Bingo reset for ${label} (${result.count} car(s)).`);
        res.json({ success: true, count: result.count });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/logout', (req, res) => {
    req.session.destroy(() => {
        res.json({ success: true });
    });
});

app.get('/api/me', (req, res) => {
    if (req.session?.user) {
        res.json({ authenticated: true, user: req.session.user });
    } else {
        res.json({ authenticated: false });
    }
});

// Online user count (publicly accessible, updates session lastSeen if logged in)
app.get('/api/online-count', (req, res) => {
    if (req.session && req.session.user) {
        activeSessions.set(req.sessionID, { lastSeen: Date.now(), chipId: req.session.user.chipId });
    }
    pruneOfflineSessions();
    res.json({ online: activeSessions.size });
});

// --- Server Control Routes ---
// All servers at once (the panel uses this). ?logs=0 leaves the logs out.
app.get('/api/servers/status', (req, res) => {
    const includeLogs = req.query.logs !== '0';
    res.json({ servers: Object.values(gameServers).map((server) => serverStatus(server, includeLogs)) });
});

app.get('/api/servers/:id/status', (req, res) => {
    const server = gameServers[req.params.id];
    if (!server) return res.status(404).json({ error: 'Unknown server.' });
    return res.json(serverStatus(server, true));
});

app.post('/api/servers/:id/start', requireAdmin, (req, res) => {
    const server = gameServers[req.params.id];
    if (!server) return res.status(404).json({ error: 'Unknown server.' });

    if (isServerRunning(server)) {
        return res.json({ success: true, message: `${server.label} server is already running`, pid: server.process?.pid });
    }

    try {
        const child = startServer(server);
        return res.json({ success: true, message: `${server.label} server started successfully!`, pid: child.pid });
    } catch (err: any) {
        appendLog(server, `[ERROR] ${err.message}`);
        return res.status(500).json({ error: err.message || 'Failed to start server' });
    }
});

app.post('/api/servers/:id/stop', requireAdmin, (req, res) => {
    const server = gameServers[req.params.id];
    if (!server) return res.status(404).json({ error: 'Unknown server.' });

    if (!isServerRunning(server) && !server.restartTimer) {
        return res.json({ success: true, message: `${server.label} server is not running` });
    }

    try {
        stopServer(server);
        appendLog(server, 'Server stopped by user.');
        return res.json({ success: true, message: `${server.label} server stopped successfully` });
    } catch (err: any) {
        return res.status(500).json({ error: err.message || 'Failed to stop server' });
    }
});

// Old routes: they control the 6RR & 6RR+ server, so older pages and tools keep working
app.get('/api/server/status', (req, res) => {
    const status = serverStatus(gameServers['6rr'], true);
    res.json({ running: status.running, restarting: status.restarting, pid: status.pid, logs: status.logs });
});

app.post('/api/server/start', requireAdmin, (req, res) => {
    const server = gameServers['6rr'];
    if (isServerRunning(server)) {
        return res.json({ success: true, message: 'Server is already running', pid: server.process?.pid });
    }

    try {
        const child = startServer(server);
        return res.json({ success: true, message: 'Server started successfully!', pid: child.pid });
    } catch (err: any) {
        return res.status(500).json({ error: err.message || 'Failed to start server' });
    }
});

app.post('/api/server/stop', requireAdmin, (req, res) => {
    const server = gameServers['6rr'];
    if (!isServerRunning(server) && !server.restartTimer) {
        return res.json({ success: true, message: 'Server is not running' });
    }

    try {
        stopServer(server);
        appendLog(server, 'Server stopped by user.');
        return res.json({ success: true, message: 'Server stopped successfully' });
    } catch (err: any) {
        return res.status(500).json({ error: err.message || 'Failed to stop server' });
    }
});

// --- Card & Cars Management Routes ---
// Get current logged-in user's card and cars
app.get('/api/card/me', requireAuth, async (req, res) => {
    try {
        const userId = req.session.user!.id;
        const user = await prisma.user.findUnique({
            where: { id: userId },
            include: {
                cars: {
                    include: {
                        settings: true
                    }
                }
            }
        });

        if (!user) return res.status(404).json({ error: 'Card not found. Contact me for assistance.' });
        res.json({ success: true, user });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// Admin-only lookup any card
app.post('/api/card/lookup', requireAdmin, async (req, res) => {
    try {
        const { chipId, accessCode } = req.body;
        if (!chipId || !accessCode) {
            return res.status(400).json({ error: 'Both Chip ID and Access Code are required for lookup.' });
        }

        const user = await prisma.user.findFirst({
            where: {
                chipId: chipId.trim(),
                accessCode: accessCode.trim()
            },
            include: {
                cars: {
                    include: {
                        settings: true
                    }
                }
            }
        });

        if (!user) return res.status(404).json({ error: 'Card not found with the provided Chip ID and Access Code.' });
        res.json({ success: true, user });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// Update a car.
// - Tuning (power / handling) is intentionally NOT editable here.
// - Only admins can rename a car (name) or change its title; for regular users
//   those values are ignored and the existing ones are kept.
app.post('/api/car/update', requireAuth, async (req, res) => {
    try {
        const currentUser = req.session.user!;
        const isAdmin = currentUser.role === 'admin';
        const { carId, name, title, level, odometer } = req.body;
        const customizationFields = [
            'neon', 'trunk', 'plate', 'plateColor', 'plateNumber', 'customFrame',
            'customColor', 'defaultColor', 'wheel', 'wheelColor', 'aero', 'bonnet', 'wing'
        ] as const;

        const parsedCarId = Number.parseInt(String(carId), 10);
        if (!Number.isInteger(parsedCarId) || parsedCarId < 1) {
            return res.status(400).json({ error: 'A valid car ID is required.' });
        }

        const existing = await prisma.car.findUnique({ where: { carId: parsedCarId } });
        if (!existing) {
            return res.status(404).json({ error: 'Car not found.' });
        }

        // Regular users can only update cars belonging to their own card.
        if (!isAdmin && existing.userId !== currentUser.id) {
            return res.status(403).json({ error: 'Forbidden: You can only edit cars belonging to your card.' });
        }

        const data: Record<string, any> = {
            // Admin only: car name and title
            name: isAdmin && name !== undefined ? String(name) : existing.name,
            title: isAdmin && title !== undefined ? String(title) : existing.title,
            level: level !== undefined ? Number.parseInt(String(level), 10) : existing.level,
            odometer: odometer !== undefined ? Number.parseInt(String(odometer), 10) : existing.odometer
        };

        for (const field of customizationFields) {
            if (req.body[field] !== undefined) {
                const value = Number.parseInt(String(req.body[field]), 10);
                if (!Number.isInteger(value) || value < 0) {
                    return res.status(400).json({ error: `Invalid value for ${field}; use a whole number of 0 or greater.` });
                }
                data[field] = value;
            }
        }

        for (const field of ['level', 'odometer']) {
            if (!Number.isInteger(data[field]) || data[field] < 0) {
                return res.status(400).json({ error: `${field} must be a whole number of 0 or greater.` });
            }
        }

        const updated = await prisma.car.update({
            where: { carId: parsedCarId },
            data
        });

        res.json({ success: true, car: updated });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// Change a car's nameplate and its variation (stored in the car's settings)
app.post('/api/car/nameplate', requireAuth, async (req, res) => {
    try {
        const currentUser = req.session.user!;
        const { carId, nameplate, nameplateColor } = req.body;

        const parsedCarId = Number.parseInt(String(carId), 10);
        if (!Number.isInteger(parsedCarId) || parsedCarId < 1) {
            return res.status(400).json({ error: 'A valid car ID is required.' });
        }

        if (nameplate === undefined && nameplateColor === undefined) {
            return res.status(400).json({ error: 'Send a nameplate and/or a variation to change.' });
        }

        const existing = await prisma.car.findUnique({ where: { carId: parsedCarId } });
        if (!existing) {
            return res.status(404).json({ error: 'Car not found.' });
        }

        // Regular users can only update cars belonging to their own card.
        if (currentUser.role !== 'admin' && existing.userId !== currentUser.id) {
            return res.status(403).json({ error: 'Forbidden: You can only edit cars belonging to your card.' });
        }

        const data: Record<string, number> = {};

        if (nameplate !== undefined) {
            const value = Number.parseInt(String(nameplate), 10);
            if (!Number.isInteger(value) || value < 0 || value > MAX_NAMEPLATE) {
                return res.status(400).json({ error: `Nameplate must be a whole number from 0 to ${MAX_NAMEPLATE}.` });
            }
            data.nameplate = value;
        }

        if (nameplateColor !== undefined) {
            const value = Number.parseInt(String(nameplateColor), 10);
            if (!Number.isInteger(value) || value < 0 || value > MAX_NAMEPLATE_VARIATION) {
                return res.status(400).json({ error: `Variation must be a whole number from 0 to ${MAX_NAMEPLATE_VARIATION}.` });
            }
            data.nameplateColor = value;
        }

        const settings = await prisma.carSettings.update({
            where: { dbId: existing.carSettingsDbId },
            data
        });

        res.json({
            success: true,
            nameplate: settings.nameplate,
            nameplateColor: settings.nameplateColor
        });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// Normal close (Ctrl+C or closing the window)
function shutdown() {
    killAllServersNow();
    process.exit(0);
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, shutdown);
}

// Unexpected error in the panel itself: print it, stop the servers cleanly and exit
// with an error code. If you start the panel with run.js, it is started again after 5 seconds
// (and the servers that start automatically start again with it).
function handleFatalError(label: string, err: unknown) {
    console.error(`[${new Date().toLocaleTimeString()}] [PANEL ${label}]`, err);
    killAllServersNow();
    process.exit(1);
}

process.on('uncaughtException', (err) => handleFatalError('uncaughtException', err));
process.on('unhandledRejection', (reason) => handleFatalError('unhandledRejection', reason));

app.listen(WEB_PORT, '0.0.0.0', () => {
    console.log(`Bayshore Control Web Panel is running on http://localhost:${WEB_PORT}`);

    // Start the servers that are set to start automatically
    for (const server of Object.values(gameServers)) {
        if (!server.autoStart) continue;
        try {
            startServer(server);
        } catch (err: any) {
            appendLog(server, `[ERROR] ${err.message}`);
            console.error(`[${server.label}] ${err.message}`);
        }
    }
});
