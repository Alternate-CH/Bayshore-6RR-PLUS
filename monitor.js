// Server status monitor -> Discord webhook & slash commands
//
// Needs a .env file next to this script:
//     WEBHOOK_URL=https://discord.com/api/webhooks/ID/TOKEN
//     DISCORD_BOT_TOKEN=your_bot_token (enables /status slash command in Discord)
//     DISCORD_CLIENT_ID=your_client_id (optional, defaults to application ID)
//     DISCORD_GUILD_ID=your_guild_id (optional, for instant guild slash commands)
//
// Behavior:
//     - Checks the server every minute.
//     - Sends a status message on startup, then one every 10 minutes.
//     - If something is down, rechecks twice within 30 seconds.
//       If it is still down, sends a warning right away.
//     - When it comes back, sends a recovery message right away.
//     - Pauses downtime warnings while maintenance mode is active.
//
// Monitor mode:
//     node monitor.js
//     While it runs, type commands in terminal:
//         /status                 Check the server now (console only)
//         /status discord         Send current server status to Discord
//         /maintenance [on/off]   Toggle/set maintenance mode (announces to Discord)
//         /closing [message]      Announce server closing to Discord
//         /help                   Show available commands
//     Type any text without a leading / and press Enter to send it to Discord.
//
// Discord slash command:
//     /status                 Check server and services status in Discord
//
// One-shot mode (send a message/announcement and exit):
//     node monitor.js say Server restarting in 5 minutes
//     node monitor.js closing Server closing in 10 minutes
//     node monitor.js maintenance on Upgrading database

const fs = require("fs");
const path = require("path");
const net = require("net");
const readline = require("readline");
const {
    Client,
    Events,
    GatewayIntentBits,
    REST,
    Routes,
    SlashCommandBuilder,
} = require("discord.js");

// ---------------- .ENV LOADER ----------------

// Reads .env (next to this file) into process.env. Real env vars win.
function loadEnv() {
    let text;

    try {
        text = fs.readFileSync(path.join(__dirname, ".env"), "utf8");
    } catch {
        return; // no .env file
    }

    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();

        if (!line || line.startsWith("#")) continue;

        const eq = line.indexOf("=");
        if (eq < 1) continue;

        const key = line.slice(0, eq).trim();
        let value = line.slice(eq + 1).trim();

        // Strip surrounding quotes
        if (
            (value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))
        ) {
            value = value.slice(1, -1);
        }

        if (!(key in process.env)) {
            process.env[key] = value;
        }
    }
}

loadEnv();

// ---------------- SETTINGS ----------------

const WEBHOOK_URL = (process.env.WEBHOOK_URL || process.env.DISCORD_WEBHOOK_URL || "").trim();
const BOT_TOKEN = (process.env.DISCORD_BOT_TOKEN || "").trim();
const CLIENT_ID = (process.env.DISCORD_CLIENT_ID || "").trim();
const GUILD_ID = (process.env.DISCORD_GUILD_ID || "").trim();

const SERVER_NAME = "ALT CH Server";
const HOST = (process.env.SERVER_IP || process.env.HOST || "127.0.0.1").trim();
const WEB_PORT = (process.env.WEB_PORT || "3000").trim();
const WEBSITE_URL = `http://${HOST}:${WEB_PORT}/`;

const ACCESS_NOTE =
    `🌐 To access the website, connect to Radmin VPN and go to ${WEBSITE_URL}. You must connect to radmin VPN first to be able to access the website.`;

const GAME_PORTS = [
    { name: "Web / game server", port: 80 },
    { name: "ALL.Net startup", port: 9002 },
];

const CHECK_INTERVAL_MS = 60 * 1000;        // Check every minute
const STATUS_INTERVAL_MS = 10 * 60 * 1000;  // Status message every 10 minutes
const TIMEOUT_MS = 5000;

// When a problem is found: recheck this many times, this far apart.
// 2 rechecks x 15 s = 30 seconds total.
const RECHECKS = 2;
const RECHECK_GAP_MS = 15 * 1000;

// ---------------- STATE ----------------

let maintenanceMode = false;
let maintenanceReason = "";
let lastReportedState = null;
let lastSentAt = 0; // 0 = send on the first check after boot
let running = false;
let discordClient = null;

// ---------------- HELPERS ----------------

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// Send any payload to the Discord webhook. Returns true if it was sent.
async function postWebhook(body) {
    try {
        const res = await fetch(WEBHOOK_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });

        if (!res.ok) {
            console.error(
                `Webhook failed: HTTP ${res.status} ${await res.text()}`
            );
            return false;
        }

        console.log("Discord message sent.");
        return true;
    } catch (err) {
        console.error("Webhook error:", err.message);
        return false;
    }
}

// Send a custom text message to Discord.
// allowed_mentions stops @everyone / @here / role pings from being triggered.
async function sendMessage(text) {
    if (text.length > 2000) {
        console.error(`Message is too long (${text.length}/2000 characters).`);
        return false;
    }

    return postWebhook({
        username: `${SERVER_NAME} Status`,
        content: text,
        allowed_mentions: { parse: [] },
    });
}

// Send a maintenance mode announcement to Discord.
async function sendMaintenanceAnnouncement(enabled, reason = "") {
    let title;
    let description;
    let color;

    if (enabled) {
        title = `🛠️ ${SERVER_NAME}: Maintenance Mode Enabled`;
        const note = reason ? `\n\n**Reason:** ${reason}` : "";
        description = `⚠️ **The server is now in MAINTENANCE MODE.**${note}\n\nServices may be temporarily unavailable or restarting. Automated downtime warning alerts are paused.\n\n${ACCESS_NOTE}`;
        color = 0xf1c40f; // Gold / Yellow
    } else {
        title = `✅ ${SERVER_NAME}: Maintenance Completed`;
        description = `🎉 **Maintenance has finished!**\n\nThe server is back online and normal automated monitoring has resumed.\n\n${ACCESS_NOTE}`;
        color = 0x2ecc71; // Green
    }

    return postWebhook({
        username: `${SERVER_NAME} Maintenance`,
        embeds: [
            {
                title,
                description,
                color,
                timestamp: new Date().toISOString(),
                footer: { text: `${SERVER_NAME} Monitor` },
            },
        ],
    });
}

// Send a server closing announcement to Discord.
async function sendClosingAnnouncement(customMessage = "") {
    const text = (customMessage || "").trim();
    const description = text
        ? `📢 **Closing Announcement**\n\n${text}\n\n${ACCESS_NOTE}`
        : `📢 **Closing Announcement**\n\nThe server is closing soon. Please finish your games and make sure your progress is saved. Thank you for playing!\n\n${ACCESS_NOTE}`;

    return postWebhook({
        username: `${SERVER_NAME} Announcement`,
        embeds: [
            {
                title: `🛑 ${SERVER_NAME}: Server Closing Announcement`,
                description,
                color: 0xe74c3c, // Red
                timestamp: new Date().toISOString(),
                footer: { text: `${SERVER_NAME} Monitor` },
            },
        ],
    });
}

// Toggle or update maintenance mode state.
async function setMaintenanceMode(enable, reason = "") {
    if (enable) {
        maintenanceMode = true;
        maintenanceReason = reason || "Scheduled maintenance in progress.";
        console.log(`[${new Date().toLocaleTimeString()}] 🛠️ Maintenance mode ENABLED${reason ? `: ${reason}` : ""}`);
        console.log("  Automated downtime warning alerts are now paused.");
        await sendMaintenanceAnnouncement(true, maintenanceReason);
    } else {
        maintenanceMode = false;
        maintenanceReason = "";
        console.log(`[${new Date().toLocaleTimeString()}] ✅ Maintenance mode DISABLED. Normal monitoring resumed.`);
        await sendMaintenanceAnnouncement(false);
        // Trigger an immediate check and update state
        safeTick();
    }
}

// Check whether the website responds.
async function checkWebsite() {
    try {
        const res = await fetch(WEBSITE_URL, {
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });

        return { up: true, status: res.status };
    } catch {
        return { up: false, status: null };
    }
}

// Check whether a TCP port accepts connections.
function checkPort(host, port, timeoutMs) {
    return new Promise((resolve) => {
        const socket = new net.Socket();
        let finished = false;

        function finish(connected) {
            if (finished) return;
            finished = true;
            socket.destroy();
            resolve(connected);
        }

        socket.setTimeout(timeoutMs);
        socket.once("connect", () => finish(true));
        socket.once("timeout", () => finish(false));
        socket.once("error", () => finish(false));

        socket.connect(port, host);
    });
}

// Determine the overall server status: "online", "game_down" or "web_down".
async function checkServer() {
    const web = await checkWebsite();

    // Skip game port checks if the website is unreachable.
    if (!web.up) {
        return { state: "web_down", web, ports: [] };
    }

    const ports = await Promise.all(
        GAME_PORTS.map(async (p) => ({
            ...p,
            up: await checkPort(HOST, p.port, TIMEOUT_MS),
        }))
    );

    const state = ports.every((p) => p.up)
        ? "online"
        : "game_down";

    return { state, web, ports };
}

// One-line summary of a check result (for the console).
function describe(result) {
    return (
        `${result.state}` +
        ` | website: ${result.web.up ? "up" : "down"}` +
        (
            result.ports.length
                ? " | " +
                  result.ports
                      .map((p) => `${p.port}: ${p.up ? "up" : "down"}`)
                      .join(" ")
                : ""
        )
    );
}

const STATE_INFO = {
    online: {
        icon: "🟢",
        label: "ONLINE",
        color: 0x2ecc71,
        note: "The website and game server are both up.",
    },
    game_down: {
        icon: "🟠",
        label: "WEBSITE UP, GAME SERVER OFF",
        color: 0xe67e22,
        note: "The website responds, but at least one game port is not responding.",
    },
    web_down: {
        icon: "🔴",
        label: "OFFLINE",
        color: 0xe74c3c,
        note: "The website is not responding.",
    },
};

// Send a status message to Discord via webhook. Returns true if it was sent.
// kind: "startup" | "status" | "warning" | "recovery"
async function sendWebhook(result, kind) {
    const { state, web, ports } = result;
    const info = STATE_INFO[state];

    let title;
    let note = info.note;

    if (kind === "startup") {
        title = `${info.icon} ${SERVER_NAME} monitor started: ${info.label}`;
        note = `Monitoring started. ${note}`;
    } else if (kind === "recovery") {
        title = `${info.icon} ${SERVER_NAME} is back ONLINE`;
    } else if (kind === "warning") {
        title = `⚠️ ${info.icon} ${SERVER_NAME}: ${info.label}`;
        note = `${note} Confirmed by ${RECHECKS} rechecks.`;
    } else {
        title = `${info.icon} ${SERVER_NAME} status: ${info.label}`;
    }

    const lines = [
        `${web.up ? "🟢" : "🔴"} Website (port 3000)` +
            (web.up ? ` - HTTP ${web.status}` : ""),
        ...ports.map(
            (p) =>
                `${p.up ? "🟢" : "🔴"} ${p.name} (port ${p.port})`
        ),
    ];

    const maintenanceBanner = maintenanceMode
        ? `\n\n🛠️ **NOTE: Server is currently in MAINTENANCE MODE.**${maintenanceReason ? ` (${maintenanceReason})` : ""}`
        : "";

    return postWebhook({
        username: `${SERVER_NAME} Status`,
        embeds: [
            {
                title,
                description:
                    lines.join("\n") +
                    maintenanceBanner +
                    `\n\n${note}\n\n${ACCESS_NOTE}`,
                color: maintenanceMode ? 0xf1c40f : info.color,
                timestamp: new Date().toISOString(),
            },
        ],
    });
}

// Recheck a problem RECHECKS times, RECHECK_GAP_MS apart.
// Returns { confirmed, result }. Confirmed only if every recheck
// shows the same state as the first check.
async function confirmProblem(first) {
    let latest = first;

    for (let i = 1; i <= RECHECKS; i++) {
        await sleep(RECHECK_GAP_MS);
        latest = await checkServer();

        console.log(`  recheck ${i}/${RECHECKS}: ${describe(latest)}`);

        if (latest.state !== first.state) {
            return { confirmed: false, result: latest };
        }
    }

    return { confirmed: true, result: latest };
}

// Perform one monitoring cycle.
async function tick() {
    const time = new Date().toLocaleTimeString();

    try {
        let result = await checkServer();

        if (maintenanceMode) {
            console.log(`[${time}] (Maintenance mode active) ${describe(result)}`);
            // While in maintenance mode, suppress automated downtime alert warnings to Discord
            return;
        }

        console.log(`[${time}] ${describe(result)}`);

        // New problem (not yet reported): recheck before warning
        if (result.state !== "online" && result.state !== lastReportedState) {
            console.log(
                `  problem found, rechecking ${RECHECKS}x over ${(RECHECKS * RECHECK_GAP_MS) / 1000}s...`
            );

            const check = await confirmProblem(result);

            if (!check.confirmed) {
                console.log("  state changed during recheck; no warning sent.");
                return; // the next regular check will look again
            }

            result = check.result;
        }

        let kind = null;

        if (lastReportedState !== null && result.state !== lastReportedState) {
            // State changed (confirmed problem, or recovery)
            kind = result.state === "online" ? "recovery" : "warning";
        } else if (lastReportedState === null) {
            kind = "startup";
        } else if (
            Date.now() - lastSentAt >=
            STATUS_INTERVAL_MS - CHECK_INTERVAL_MS / 2
        ) {
            kind = "status";
        }

        if (!kind) return;

        // If the message fails to send, it is retried on the next check
        if (await sendWebhook(result, kind)) {
            lastReportedState = result.state;
            lastSentAt = Date.now();
        }
    } catch (err) {
        console.error("Monitoring error:", err.message);
    }
}

// Prevent monitoring cycles from overlapping.
async function safeTick() {
    if (running) {
        console.log("Previous check still running; skipping this cycle.");
        return;
    }

    running = true;

    try {
        await tick();
    } finally {
        running = false;
    }
}

// ---------------- DISCORD BOT (/status) ----------------

async function initDiscordBot() {
    if (!BOT_TOKEN) {
        console.log("Note: DISCORD_BOT_TOKEN not found in .env; Discord /status slash command will not be active.");
        return;
    }

    // Determine Client ID
    let clientId = CLIENT_ID;
    if (!clientId) {
        try {
            const b64 = BOT_TOKEN.split(".")[0];
            clientId = Buffer.from(b64, "base64").toString("utf-8");
        } catch {}
    }
    if (!clientId) clientId = "";

    const statusSlashCommand = new SlashCommandBuilder()
        .setName("status")
        .setDescription(`Check the current ${SERVER_NAME} server and services status`)
        .setDMPermission(true);

    try {
        const rest = new REST({ version: "10" }).setToken(BOT_TOKEN);
        const route = GUILD_ID
            ? Routes.applicationGuildCommands(clientId, GUILD_ID)
            : Routes.applicationCommands(clientId);

        // Fetch existing commands so we don't accidentally wipe /card if bot.js registered it
        let existingCommands = [];
        try {
            existingCommands = await rest.get(route);
        } catch {}

        const commandsToRegister = [statusSlashCommand.toJSON()];
        if (Array.isArray(existingCommands)) {
            for (const cmd of existingCommands) {
                if (cmd.name !== "status") {
                    commandsToRegister.push(cmd);
                }
            }
        }

        await rest.put(route, { body: commandsToRegister });
        console.log(`Discord slash command /status registered${GUILD_ID ? " for server " + GUILD_ID : " globally"}.`);
    } catch (err) {
        console.error("Warning: Could not register Discord slash command:", err.message);
    }

    try {
        discordClient = new Client({ intents: [GatewayIntentBits.Guilds] });

        discordClient.once(Events.ClientReady, (c) => {
            console.log(`Discord bot connected as ${c.user.tag} (ready for /status command).`);
        });

        discordClient.on(Events.InteractionCreate, async (interaction) => {
            if (!interaction.isChatInputCommand()) return;
            if (interaction.commandName !== "status") return;

            try {
                await interaction.deferReply();

                const result = await checkServer();
                const { state, web, ports } = result;

                let title;
                let color;
                let statusDescription;

                if (maintenanceMode) {
                    title = `🛠️ ${SERVER_NAME}: MAINTENANCE MODE`;
                    color = 0xf1c40f;
                    statusDescription = `⚠️ **Server is currently in MAINTENANCE MODE.**\n${maintenanceReason ? `Reason: ${maintenanceReason}\n` : ""}Automated downtime alerts are paused.`;
                } else {
                    const info = STATE_INFO[state] || STATE_INFO.online;
                    title = `${info.icon} ${SERVER_NAME}: ${info.label}`;
                    color = info.color;
                    statusDescription = info.note;
                }

                const lines = [
                    `${web.up ? "🟢" : "🔴"} Website (port 3000)${web.up ? ` - HTTP ${web.status}` : " - Down"}`,
                    ...ports.map(
                        (p) => `${p.up ? "🟢" : "🔴"} ${p.name} (port ${p.port}) - ${p.up ? "Online" : "Offline"}`
                    ),
                ];

                const embed = {
                    title,
                    description: [
                        statusDescription,
                        "",
                        "**Service Details:**",
                        ...lines,
                        "",
                        ACCESS_NOTE,
                    ].join("\n"),
                    color,
                    timestamp: new Date().toISOString(),
                    footer: {
                        text: `${SERVER_NAME} Monitor · /status`,
                    },
                };

                await interaction.editReply({ embeds: [embed] });
            } catch (err) {
                if (err.code === 10062) return; // Interaction already handled or expired
                console.error("Error handling /status Discord interaction:", err.message);
                try {
                    if (interaction.deferred) {
                        await interaction.editReply({ content: "⚠️ Could not check server status. Please try again." });
                    }
                } catch {}
            }
        });

        await discordClient.login(BOT_TOKEN);
    } catch (err) {
        console.error("Warning: Discord bot login failed:", err.message);
    }
}

// ---------------- TERMINAL / CONSOLE INPUT ----------------

// Lets you type in this window:
// Custom slash commands or free-form text sent to Discord.
function startConsoleInput() {
    const rl = readline.createInterface({ input: process.stdin });

    rl.on("line", async (line) => {
        const text = line.trim();

        if (!text) return;

        if (text === "/help") {
            console.log("\n--- Available Commands ---");
            console.log("/status                 - check server status now (console only)");
            console.log("/status discord         - send current server status embed to Discord now");
            console.log("/maintenance            - toggle maintenance mode on/off (announces to Discord)");
            console.log("/maintenance on [note]  - enable maintenance mode with optional note");
            console.log("/maintenance off        - disable maintenance mode and resume monitoring");
            console.log("/closing [message]      - announce server closing to Discord (optional message)");
            console.log("/help                   - show this help menu");
            console.log("Any normal text without a leading / is sent directly to Discord chat.\n");
            return;
        }

        if (text === "/status") {
            const result = await checkServer();
            const maintStr = maintenanceMode ? " [MAINTENANCE MODE ACTIVE]" : "";
            console.log(`[${new Date().toLocaleTimeString()}] ${describe(result)}${maintStr}`);
            return;
        }

        if (text === "/status discord" || text === "/status send" || text === "/status post") {
            const result = await checkServer();
            console.log(`[${new Date().toLocaleTimeString()}] Sending status embed to Discord...`);
            await sendWebhook(result, "status");
            return;
        }

        if (
            text === "/maintenance" ||
            text.startsWith("/maintenance ") ||
            text === "/maintenancemode" ||
            text.startsWith("/maintenancemode ") ||
            text === "/maintenance-mode" ||
            text.startsWith("/maintenance-mode ")
        ) {
            const parts = text.split(/\s+/);
            const sub = (parts[1] || "").toLowerCase();

            if (sub === "on") {
                const reason = parts.slice(2).join(" ").trim();
                await setMaintenanceMode(true, reason);
            } else if (sub === "off") {
                await setMaintenanceMode(false);
            } else if (sub === "status") {
                console.log(`Maintenance mode is currently ${maintenanceMode ? "ENABLED" : "DISABLED"}.`);
                if (maintenanceMode && maintenanceReason) {
                    console.log(`Reason: ${maintenanceReason}`);
                }
            } else {
                if (!maintenanceMode) {
                    const reason = parts.slice(1).join(" ").trim();
                    await setMaintenanceMode(true, reason);
                } else {
                    await setMaintenanceMode(false);
                }
            }
            return;
        }

        if (
            text === "/closing" ||
            text.startsWith("/closing ") ||
            text === "/announceclosing" ||
            text.startsWith("/announceclosing ") ||
            text === "/announce-closing" ||
            text.startsWith("/announce-closing ")
        ) {
            const spaceIdx = text.indexOf(" ");
            const message = spaceIdx !== -1 ? text.slice(spaceIdx + 1).trim() : "";
            console.log(`[${new Date().toLocaleTimeString()}] Sending closing announcement to Discord...`);
            await sendClosingAnnouncement(message);
            return;
        }

        if (text.startsWith("/")) {
            console.log("Unknown command. Type /help.");
            return;
        }

        await sendMessage(text);
    });
}

function startMonitor() {
    console.log(`Monitoring ${WEBSITE_URL}`);
    console.log("Status message on startup, then every 10 minutes.");
    console.log("Problems are rechecked twice in 30 seconds before a warning is sent.");
    console.log("Commands available in terminal: /status, /maintenance, /closing, /help.");
    console.log("Discord slash command: /status");
    console.log("Type any message without / to send it to Discord.");
    console.log("Press Ctrl+C to stop.\n");

    startConsoleInput();

    // Start Discord bot for /status slash command
    initDiscordBot().catch((err) => {
        console.error("Discord bot initialization error:", err.message);
    });

    // First check right away, then repeat every minute.
    safeTick();
    setInterval(safeTick, CHECK_INTERVAL_MS);
}

function cleanup() {
    if (discordClient) {
        try {
            discordClient.destroy();
        } catch {}
    }
}

process.once("SIGINT", () => {
    cleanup();
    process.exit(0);
});

process.once("SIGTERM", () => {
    cleanup();
    process.exit(0);
});

// ---------------- START ----------------

if (!WEBHOOK_URL) {
    console.error("WEBHOOK_URL not found. Add it to .env next to monitor.js:");
    console.error("WEBHOOK_URL=https://discord.com/api/webhooks/ID/TOKEN");
    process.exit(1);
}

const cliArgs = process.argv.slice(2);

if (cliArgs[0] === "say") {
    // One-shot mode: node monitor.js say your message here
    const text = cliArgs.slice(1).join(" ").trim();

    if (!text) {
        console.error("Usage: node monitor.js say your message here");
        process.exit(1);
    }

    sendMessage(text).then((ok) => process.exit(ok ? 0 : 1));
} else if (cliArgs[0] === "closing" || cliArgs[0] === "announce-closing") {
    const text = cliArgs.slice(1).join(" ").trim();
    sendClosingAnnouncement(text).then((ok) => process.exit(ok ? 0 : 1));
} else if (cliArgs[0] === "maintenance") {
    const sub = (cliArgs[1] || "").toLowerCase();
    const enabled = sub !== "off";
    const reason = sub === "on" ? cliArgs.slice(2).join(" ").trim() : cliArgs.slice(1).join(" ").trim();
    sendMaintenanceAnnouncement(enabled, reason).then((ok) => process.exit(ok ? 0 : 1));
} else {
    startMonitor();
}
