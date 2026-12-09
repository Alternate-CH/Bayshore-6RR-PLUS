import bodyParser from "body-parser";
import { Application } from "express";
import { unzipSync } from "zlib";
import { Module } from "./module";
import iconv from "iconv-lite";
import { Config } from "./config";

// Fallback address used when "serverIp" is empty in the config
const DEFAULT_SERVER_IP = process.env.SERVER_IP || "127.0.0.1";

// TODO: Move this into the config
const STARTUP_URI = `https://${Config.getConfig().serverIp || DEFAULT_SERVER_IP}:9002`;
const STARTUP_HOST = `${Config.getConfig().serverIp || DEFAULT_SERVER_IP}:9002`;

export default class AllnetModule extends Module {
    register(app: Application): void {
        app.use(bodyParser.raw({
            type: '*/*',
            limit: '50mb' // prevents PayloadTooLargeError
        }));

        app.use("/sys/servlet/PowerOn", function(req, res, next) {
            console.log('amauthd');

            if (req.method !== "POST") {
                return res.status(405).end();
            }

            // Re-validation requests (reval at scheduled time) may arrive as
            // plain text or raw body instead of application/x-www-form-urlencoded.
            // We need to handle both formats to avoid the socket hanging and
            // AMAuthd declaring the server unreachable (WSAECONNREFUSED / timeout).
            let reqParams: Record<string, string> = {};

            const rawBody = req.body?.toString?.('ascii') ?? '';

            if (req.is("application/x-www-form-urlencoded")) {
                const base64 = rawBody;
                const zbytes = new Uint8Array(Buffer.from(base64, "base64"));
                const bytes = unzipSync(zbytes);
                const str = bytes.toString("ascii").trim();

                str.split("&").forEach((kvp: string) => {
                    const [key, val] = kvp.split("=");
                    if (key) reqParams[key] = val ?? "";
                });
            } else {
                // Plain text reval — body may be empty or already decoded key=value pairs
                rawBody.trim().split("&").forEach((kvp: string) => {
                    const [key, val] = kvp.split("=");
                    if (key) reqParams[key] = val ?? "";
                });
            }

            const send_ = res.send;

            req.body = reqParams;
            res.send = (resParams: Record<string, any>) => {
                const str =
                    Object.entries(resParams)
                        .map(([key, val]) => key + "=" + val)
                        .join("&") + "\n";

                res.set("content-type", "text/plain");

                const bin = iconv.encode(str, "shift_jis");

                return send_.apply(res, [bin]);
            };

            return next();
        });
        
        app.post("/sys/servlet/PowerOn", function(req, res) {
            console.log('ALL.net: Startup request');
            
            const now = new Date();
            const adjusted = now;

            // Venue info: uses the config value, or a default if it is empty
            // (an empty value makes the game show "<not set.>")
            let shopName = Config.getConfig().shopName || "Bayshore 6RR and 6RR+ Alter_CH";
            let shopNick = Config.getConfig().shopNickname || "Bayshore 6RR and 6RR+ Alter_CH";
            let regionName = Config.getConfig().regionName || "IDN0123";
            let placeId = Config.getConfig().placeId || "IDN0123";
            let country = Config.getConfig().country || "IDN";
            let regionId = Config.getConfig().regionId || "18";

            // TODO: Implement board authentication here.
        
            const resParams = {
                stat: 1,
                uri: STARTUP_URI,
                host: STARTUP_HOST,
                place_id: placeId,
                name: shopName,
                nickname: shopNick,
                region0: regionId,
                region_name0: regionName,
                region_name1: "X",
                region_name2: "Y",
                region_name3: "Z",
                country: country,
                allnet_id: "456",
                timezone: "002:00",
                setting: "",
                year: adjusted.getFullYear(),
                month: adjusted.getMonth() + 1, // JS 0-indexed month fix
                day: adjusted.getDate(),
                hour: adjusted.getHours(),
                minute: adjusted.getMinutes(),
                second: adjusted.getSeconds(),
                res_class: "PowerOnResponseVer2",
                token: req.body.token || req.body.serial || "12345678901234567890123456789012",
            };
                
            res.send(resParams);
        });
    }
}