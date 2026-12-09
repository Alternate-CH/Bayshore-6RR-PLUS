import { Application } from "express";
import { Module } from "../module";
import { Config } from "../config";
import { prisma } from "..";

// Import Proto
import * as wm from "../wmmt/wm5.proto";
import * as wmsrv from "../wmmt/service.proto";

// Import Util
import * as common from "./util/common";
import * as ranking from "./resource/ranking";


export default class ResourceModule extends Module {
    register(app: Application): void {

        // Place List
        app.get('/resource/place_list', async (req, res) => {
            console.log('place list');
            let places: wm.wm5.protobuf.Place[] = [];
            places.push(new wm.wm5.protobuf.Place({
                placeId: Config.getConfig().placeId || 'JPN0123',
                regionId: Number(Config.getConfig().regionId) || 1,
                shopName: Config.getConfig().shopName || 'Bayshore',
                country: Config.getConfig().country || 'JPN'
            }));

            let checkPlaceList = await prisma.placeList.findFirst({
                where:{ placeId: Config.getConfig().placeId }
            })

            if(!(checkPlaceList)) {
                await prisma.placeList.create({
                    data:{
                        placeId: Config.getConfig().placeId || 'JPN0123',
                        regionId: Number(Config.getConfig().regionId) || 1,
                        shopName: Config.getConfig().shopName || 'Bayshore',
                        country: Config.getConfig().country || 'JPN'
                    }
                })
            }
            let message = wm.wm5.protobuf.PlaceList.encode({places});
            common.sendResponse(message, res);
        })

        // Get Ranking data for attract screen (TA, Ghost, VS)
        app.get('/resource/ranking', async (req, res) => {
            console.log('ranking');
            let lists: wmsrv.wm5.protobuf.Ranking.List[] = [];
            let rankingTA = await ranking.getTimeAttackRanking();
            lists.push( ...rankingTA.lists );
            let rankingVSOutrun = await ranking.getVSOutrunRanking();
            lists.push( ...rankingVSOutrun.lists );
            let rankingGhostTrophies = await ranking.getGhostTrophiesRanking();
            lists.push( ...rankingGhostTrophies.lists );
            let message = wmsrv.wm5.protobuf.Ranking.encode({lists});
            common.sendResponse(message, res);
        })

        // File List
        app.get('/resource/file_list', async (req, res) => {
            console.log('file_list');
			let msg = { error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS, files: null, interval: null }
			let message = wm.wm5.protobuf.FileList.encode(msg);
            common.sendResponse(message, res);
		})

        // Ghost List
        app.get('/resource/ghost_list', async (req, res) => {
            console.log('ghost_list');
            let msg = { error: wmsrv.wm5.protobuf.ErrorCode.ERR_SUCCESS, ghosts: null };
            let message = wmsrv.wm5.protobuf.GhostList.encode(msg);
            common.sendResponse(message, res);
		})

        // Car Summary
        // The game calls this endpoint during car search.  It is intentionally
        // implemented as a normal REST GET even though the payload is protobuf:
        // query parameters are URL-decoded by Express, including full-width
        // Unicode names such as name=%EF%BC%AD.
        app.get('/resource/car_summary', async (req, res) => {
            try {
                const query = req.query as {
                    name?: string;
                    last_played_place_id?: string;
                    region_id?: string;
                    manufacturer?: string;
                    model?: string;
                };

                const where: any = {};
                if (query.name !== undefined && query.name !== '') where.name = query.name;
                if (query.region_id !== undefined && query.region_id !== '') {
                    const regionId = Number(query.region_id);
                    if (Number.isFinite(regionId)) where.regionId = regionId;
                }
                if (query.manufacturer !== undefined && query.manufacturer !== '') {
                    const manufacturer = Number(query.manufacturer);
                    if (Number.isFinite(manufacturer)) where.manufacturer = manufacturer;
                }
                if (query.model !== undefined && query.model !== '') {
                    const model = Number(query.model);
                    if (Number.isFinite(model)) where.model = model;
                }
                if (query.last_played_place_id !== undefined && query.last_played_place_id !== '') {
                    // The client sends a country code here (for example JPN),
                    // while Car stores the relation by PlaceList.id.
                    where.lastPlayedPlace = { country: query.last_played_place_id };
                }

                const cars = await prisma.car.findMany({
                    where,
                    include: { lastPlayedPlace: true },
                    orderBy: { carId: 'asc' },
                    take: 100
                });

                const summaries = cars.map((car: any) => ({
                    carId: car.carId,
                    userId: car.userId,
                    regionId: car.regionId,
                    name: car.name,
                    manufacturer: car.manufacturer,
                    model: car.model,
                    visualModel: car.visualModel,
                    defaultColor: car.defaultColor,
                    customColor: car.customColor || 0,
                    wheel: car.wheel || 0,
                    wheelColor: car.wheelColor || 0,
                    aero: car.aero || 0,
                    bonnet: car.bonnet || 0,
                    wing: car.wing || 0,
                    mirror: car.mirror || 0,
                    sticker: car.sticker || 0,
                    stickerColor: car.stickerColor || 0,
                    sideSticker: car.sideSticker || 0,
                    sideStickerColor: car.sideStickerColor || 0,
                    roofSticker: car.roofSticker || 0,
                    roofStickerColor: car.roofStickerColor || 0,
                    neon: car.neon || 0,
                    trunk: car.trunk || 0,
                    plate: car.plate || 0,
                    plateColor: car.plateColor || 0,
                    plateNumber: car.plateNumber || 0,
                    specialSticker: car.specialSticker || 0,
                    specialStickerColor: car.specialStickerColor || 0,
                    tunePower: car.tunePower || 0,
                    tuneHandling: car.tuneHandling || 0,
                    title: car.title || '',
                    level: car.level || 0,
                    teamSticker: car.teamSticker || false,
                    teamId: car.teamId || 0,
                    teamName: car.teamName || '',
                    teamStickerFont: car.teamStickerFont || 0,
                    teamDecoration: car.teamDecoration || 0,
                    teamDecorationColor: car.teamDecorationColor || 0,
                    rivalMarker: car.rivalMarker || 0,
                    rivalMarkerColor: car.rivalMarkerColor || 0,
                    lastPlayedAt: car.lastPlayedAt || 0,
                    lastPlayedPlace: car.lastPlayedPlace ? {
                        placeId: car.lastPlayedPlace.placeId,
                        regionId: car.lastPlayedPlace.regionId,
                        shopName: car.lastPlayedPlace.shopName,
                        country: car.lastPlayedPlace.country
                    } : undefined,
                    aura: car.aura || 0,
                    auraMotif: car.auraMotif || 0,
                    ghostLevel: car.ghostLevel || 0,
                    country: car.country || 'JPN',
                    searchCode: car.searchCode || ''
                }));

                console.log(`car_summary: ${summaries.length} result(s)`, query);
                const message = wm.wm5.protobuf.CarSummary.encode({
                    hitCount: summaries.length,
                    cars: summaries
                });
                common.sendResponse(message, res);
            } catch (e) {
                console.error('car_summary failed:', e);
                res.sendStatus(500);
            }
        });

        // Car Summary Count
        app.get('/resource/car_summary_count', async (req, res) => {
            try {
                console.log('car_summary_count: Feature currently disabled');
                res.sendStatus(404);
            } catch(e) {
                res.sendStatus(500);
            }
        })
    }
}
