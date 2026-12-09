// Discord bot: /card (everyone) and /status (server health)
//
//   Chip ID     = the person's Discord username
//   Access Code = the person's Discord user ID
//
// Usage (everyone):
//     /card     -> your own card
//     /status   -> local web/game ports and bot uptime/latency
//
// Setup:
//     Set DISCORD_BOT_TOKEN in .env, then configure the IDs below.
//     node bot.js
//
// A card is issued once per Discord user and then remembered in cards.json,
// so it stays the same even if the person later changes their username.

const fs = require("fs");
const net = require("net");
const path = require("path");
const {
    Client,
    Events,
    GatewayIntentBits,
    MessageFlags,
    REST,
    Routes,
    SlashCommandBuilder,
} = require("discord.js");

require("dotenv").config({ path: path.join(__dirname, ".env") });

// ---------------- SETTINGS ----------------

// Bot token: Developer Portal -> your application -> Bot -> Reset Token. KEEP IT PRIVATE.
const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || "";

// Application ID: Developer Portal -> your application -> General Information
const CLIENT_ID = process.env.DISCORD_CLIENT_ID || "";

// Your Discord server ID (turn on Developer Mode, right-click the server, Copy Server ID).
// Commands show up instantly in this server. Leave "" for global commands (can take longer).
const GUILD_ID = process.env.DISCORD_GUILD_ID || "";

const SERVER_NAME = "ALT CH Server";
const STORE_FILE = path.join(__dirname, "cards.json");
const LOCK_FILE = path.join(__dirname, ".bot.lock");

// ------------------------------------------

// ---- Card storage (Discord user ID -> card) ----
function loadStore() {
    try {
        return JSON.parse(fs.readFileSync(STORE_FILE, "utf8"));
    } catch {
        return {};
    }
}

function saveStore(store) {
    fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 4), "utf8");
}

// ---- Slash commands ----
const cardCommand = new SlashCommandBuilder()
    .setName("card")
    .setDescription(`Get your ${SERVER_NAME} Chip ID and Access Code`)
    .setDMPermission(false);

const statusCommand = new SlashCommandBuilder()
    .setName("status")
    .setDescription("Check whether the web/game services are reachable")
    .setDMPermission(false);

async function registerCommands() {
    const rest = new REST({ version: "10" }).setToken(BOT_TOKEN);

    const route = GUILD_ID
        ? Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID)
        : Routes.applicationCommands(CLIENT_ID);

    await rest.put(route, { body: [cardCommand.toJSON(), statusCommand.toJSON()] });
    console.log(`Slash commands /card and /status registered${GUILD_ID ? " for your server" : " globally"}.`);
}

function checkLocalPort(port, timeoutMs = 2000) {
    return new Promise((resolve) => {
        const socket = net.createConnection({ host: "127.0.0.1", port });
        let finished = false;

        const finish = (online) => {
            if (finished) return;
            finished = true;
            socket.destroy();
            resolve(online);
        };

        socket.setTimeout(timeoutMs, () => finish(false));
        socket.once("connect", () => finish(true));
        socket.once("error", () => finish(false));
    });
}

function isProcessRunning(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (err) {
        return err.code === "EPERM";
    }
}

function acquireInstanceLock() {
    try {
        const fd = fs.openSync(LOCK_FILE, "wx");
        fs.writeSync(fd, String(process.pid));
        fs.closeSync(fd);
        return true;
    } catch (err) {
        if (err.code !== "EEXIST") throw err;

        let previousPid = 0;
        try {
            previousPid = Number(fs.readFileSync(LOCK_FILE, "utf8").trim());
        } catch {}

        if (Number.isInteger(previousPid) && previousPid > 0 && isProcessRunning(previousPid)) {
            console.error(`Another bot process (PID ${previousPid}) is already running from this folder. Close it before starting another.`);
            return false;
        }

        // Recover a lock left behind if the previous process was force-closed or the PC lost power.
        try {
            fs.unlinkSync(LOCK_FILE);
        } catch (unlinkErr) {
            console.error(`Could not remove stale bot lock: ${unlinkErr.message}`);
            return false;
        }

        return acquireInstanceLock();
    }
}

function releaseInstanceLock() {
    try {
        const lockPid = Number(fs.readFileSync(LOCK_FILE, "utf8").trim());
        if (lockPid === process.pid) fs.unlinkSync(LOCK_FILE);
    } catch {}
}

// ---- Bot ----
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, (c) => {
    console.log(`Bot online as ${c.user.tag}.`);
});

client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName !== "status" && interaction.commandName !== "card") return;

    try {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        if (interaction.commandName === "status") {
            const [webOnline, allnetOnline] = await Promise.all([
                checkLocalPort(80),
                checkLocalPort(9002),
            ]);
            const allOnline = webOnline && allnetOnline;
            const gatewayPing = Math.round(client.ws.ping);
            const uptimeMinutes = Math.floor((client.uptime || 0) / 60000);
            const uptimeHours = Math.floor(uptimeMinutes / 60);
            const uptimeRemainder = uptimeMinutes % 60;

            await interaction.editReply({
                content: [
                    `${allOnline ? "🟢" : "🟠"} **${SERVER_NAME} status**`,
                    `Web/game (port 80): ${webOnline ? "🟢 Online" : "🔴 Offline"}`,
                    `ALL.Net startup (port 9002): ${allnetOnline ? "🟢 Online" : "🔴 Offline"}`,
                    `Bot gateway: ${gatewayPing >= 0 ? `${gatewayPing} ms` : "connecting"} · Bot uptime: ${uptimeHours}h ${uptimeRemainder}m`,
                ].join("\n"),
            });
            return;
        }

        if (interaction.commandName !== "card") return;

        // Everyone can use /card, but only for their own account
        const target = interaction.user;

        const store = loadStore();
        let card = store[target.id];
        let isNew = false;

        if (!card) {
            card = {
                chipId: target.username,   // Chip ID = Discord username
                accessCode: target.id,     // Access Code = Discord user ID
                createdAt: new Date().toISOString(),
            };

            store[target.id] = card;
            saveStore(store);
            isNew = true;
            console.log(`Card created for ${target.username} (${target.id})`);
        }

        const lines = [
            isNew
                ? `🎴 **New ${SERVER_NAME} card for <@${target.id}>**`
                : `🎴 **${SERVER_NAME} card for <@${target.id}>** (already issued)`,
            "",
            "```",
            `Chip ID:     ${card.chipId}`,
            `Access Code: ${card.accessCode}`,
            "```",
        ];

        // ephemeral = only the user can see this reply; no one gets pinged
        await interaction.editReply({
            content: lines.join("\n"),
            allowedMentions: { parse: [] },
        });
    } catch (err) {
        console.error(`Error handling /${interaction.commandName} (interaction ${interaction.id}):`, err);

        // Discord invalidates an interaction if it expired or another process already acknowledged it.
        if (err.code === 10062) return;

        if (interaction.deferred) {
            await interaction
                .editReply({ content: "Something went wrong. Please try again." })
                .catch(() => {});
        } else if (!interaction.replied) {
            await interaction
                .reply({ content: "Something went wrong. Please try again.", flags: MessageFlags.Ephemeral })
                .catch(() => {});
        }
    }
});

process.on("unhandledRejection", (err) => console.error("Unhandled error:", err));

// ---------------- START ----------------

if (!BOT_TOKEN) {
    console.error("Set DISCORD_BOT_TOKEN in your .env file before starting the bot.");
    process.exit(1);
}

if (!acquireInstanceLock()) process.exit(1);
process.once("exit", releaseInstanceLock);

(async () => {
    try {
        await registerCommands();
        await client.login(BOT_TOKEN);
    } catch (err) {
        console.error("Could not start the bot:", err.message);
        process.exit(1);
    }
})();
