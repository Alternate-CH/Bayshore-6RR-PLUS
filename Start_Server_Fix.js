const { spawn } = require('child_process');

function startServer() {
    const server = spawn('node', ['dist'], { stdio: 'inherit', shell: true });

    server.on('exit', (code) => {
        console.log(`Server exited with code ${code}. Restarting in 5s...`);
        setTimeout(startServer, 5000);
    });

    server.on('error', (err) => {
        console.error('Failed to start server:', err);
        setTimeout(startServer, 5000);
    });
}

startServer();
