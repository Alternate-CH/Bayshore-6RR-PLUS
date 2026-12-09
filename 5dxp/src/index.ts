// Bayshore - a Wangan Midnight Maximum Tune 6 private server.
// Made with love by Luna, and part of Project Asakura.

import express, { Router } from 'express';
import {PrismaClient} from '@prisma/client';
import https, {globalAgent} from 'https';
import http from 'http';
import fs from 'fs';
import path from 'path';
import bodyParser from 'body-parser';
import AllnetModule from './allnet';
import MuchaModule from './mucha';
import { Config } from './config';
import process from 'process';
import * as Sentry from '@sentry/node';
import * as Tracing from '@sentry/tracing';
import * as common from './modules/util/common';

import * as dotenv from "dotenv";
dotenv.config({path: path.resolve(__dirname, '..', '.env')});

function getPort(name: string, defaultPort: number): number {
    const value = process.env[name];
    if (value === undefined) return defaultPort;

    const port = Number(value);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`Invalid ${name} value: expected a port from 1 to 65535`);
    }

    return port;
}

// FIX: this codebase uses plain `async (req, res) => {...}` route handlers
// everywhere without a wrapper - Express 4 does not catch rejected promises
// from those on its own, so any unhandled error inside ANY async route
// handler becomes an "unhandledRejection", which (on modern Node) terminates
// the whole process by default. A single bad/stale request from one player
// should never be able to take the whole server down for everyone else.
// Individual handlers should still be fixed with their own try/catch where
// practical (see users.ts for examples), but this is a last-resort safety net.
process.on('unhandledRejection', (reason) => {
    console.error('[UNHANDLED_REJECTION] A request failed without being caught - the server is staying up, but this should still be fixed at the source:', reason);
});

globalAgent.options.keepAlive = true;

// @ts-ignore
require('http').globalAgent.options.keepAlive = true;

export const prisma = new PrismaClient();

const appRouter = Router();

const PORT_ALLNET = getPort('ALLNET_PORT', 80);
const PORT_MUCHA = getPort('MUCHA_PORT', 10082);
const PORT_BNGI = getPort('SERVICE_PORT', 9002);

const app = express();
const muchaApp = express();
const allnetApp = express();

app.use(bodyParser.raw({
    type: '*/*'
}));

let useSentry = !!Config.getConfig().sentryDsn;
if (useSentry) {
    Sentry.init({
        dsn: Config.getConfig().sentryDsn,
        integrations: [
            new Sentry.Integrations.Http({tracing: true}),
            new Tracing.Integrations.Express({
                router: appRouter,
            })
        ],

        tracesSampleRate: 0.5
    });
}

// Get the current timestamp
let timestamp: string = common.getTimeStamp();

if (useSentry) {
    app.use(Sentry.Handlers.requestHandler());
    app.use(Sentry.Handlers.tracingHandler());
}

app.use((req, res, next) => {
    // Standardize URL by replacing multiple slashes with a single slash
    if (req.url.startsWith('//')) {
        req.url = req.url.replace(/\/+/g, '/');
    }
    console.log(timestamp+` [  MAIN] ${req.method} ${req.url}`);
    next()
});

muchaApp.use((req, res, next) => {
    console.log(timestamp+` [ MUCHA] ${req.method} ${req.url}`);
    next()
});

allnetApp.use((req, res, next) => {
    console.log(timestamp+` [ALLNET] ${req.method} ${req.url}`);
    next()
});

// Get all of the files in the modules directory
let dirs = fs.readdirSync('dist/modules');
// Loop over the files
for (let i of dirs) 
{
    // If the file is a .js file
    if (i.endsWith('.js')) 
    {
        // Require the module file
        let mod = require(`./modules/${i.substring(0, i.length - 3)}`); // .js extension

        // Skip helper files that don't export a Module class
        if (!mod.default || typeof mod.default !== 'function') continue;

        // Create an instance of the module
        let inst = new mod.default();

        // Register the module with the app
        inst.register(appRouter);
    }
}

// Host on / and /wmmt5/ path
app.use('/', appRouter);
app.use('/wmmt5/', appRouter);

app.use((req, res) => {
    console.log(timestamp+` [  MAIN] ${req.method} ${req.url} is unhandled`);
    res.status(200).end();
})

// Register the ALL.NET / Mucha Server
new AllnetModule().register(allnetApp);
new MuchaModule().register(muchaApp);

// Sentry is in use
if (useSentry)
{
    // Use the sentry error handler
    app.use(Sentry.Handlers.errorHandler());
}

// Get the wangan key / certificate file
let key = fs.readFileSync('./server_wangan.key');
let cert = fs.readFileSync('./server_wangan.crt');

// Create the (ALL.Net) server
http.createServer(allnetApp).listen(PORT_ALLNET, '0.0.0.0', 511, () => {
    console.log(`ALL.net server listening on port ${PORT_ALLNET}!`);
    let unix = Config.getConfig().unix;
    if (unix && process.platform == 'linux') {
        console.log('Downgrading permissions...');
        process.setgid!(unix.setgid);
        process.setuid!(unix.setuid);
        console.log('Done!');
    }
})

// Create the mucha server
https.createServer({key, cert}, muchaApp).listen(PORT_MUCHA, '0.0.0.0', 511, () => {
    console.log(`Mucha server listening on port ${PORT_MUCHA}!`);
})

// Create the game server
https.createServer({key, cert}, app).listen(PORT_BNGI, '0.0.0.0', 511, () => {
    console.log(`Game server listening on port ${PORT_BNGI}!`);
})
