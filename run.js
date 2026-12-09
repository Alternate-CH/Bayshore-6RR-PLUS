// Keeps the web panel running.
// If the panel (dist/web.js) stops because of an error, it is started again after 5 seconds.
//
// Put this file in the project folder, next to package.json, then:
//     yarn build
//     node run.js
//
// Press Ctrl+C (or close the window) to stop everything for good.

const { spawn } = require("child_process");
const path = require("path");

const RESTART_DELAY_MS = 5000;

let child = null;
let stopping = false;
let restartTimer = null;

function log(message) {
    console.log(`[run.js ${new Date().toLocaleTimeString()}] ${message}`);
}

function scheduleRestart() {
    if (stopping || restartTimer) return;

    log(`Something bad has happened. Shit!!! Now you'll have to wait ${RESTART_DELAY_MS / 1000} seconds...`);

    restartTimer = setTimeout(() => {
        restartTimer = null;
        start();
    }, RESTART_DELAY_MS);
}

function start() {
    log("Waking up the panel from hibernation (node dist/web.js)...");

    child = spawn(process.execPath, [path.join("dist", "web.js")], {
        cwd: __dirname,
        stdio: "inherit",
    });

    child.on("error", (err) => {
        log(`Could not start the panel: ${err.message} Go and run netstat -ano | findstr :3000 in powershell to see if something is already using port 3000.`);
        child = null;
        scheduleRestart();
    });

    child.on("exit", (code, signal) => {
        child = null;

        if (stopping) {
            process.exit(0);
        }

        log(`Panel exited (${signal ? "signal " + signal : "code " + code}).`);
        scheduleRestart();
    });
}

// Ctrl+C / closing the window: do not restart. The panel receives the same signal and
// stops the main server itself, so just wait for it to finish (force exit after 10 seconds).
function stop() {
    if (stopping) return;
    stopping = true;

    if (restartTimer) {
        clearTimeout(restartTimer);
        restartTimer = null;
    }

    if (!child) {
        process.exit(0);
    }

    log("Stopping...");
    setTimeout(() => process.exit(0), 10000);
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, stop);
}

start();
