import { Application } from "express";
import { Module } from "../module";
import { prisma } from "..";

// Import Proto
import * as wm from "../wmmt/wm5.proto";

// Import Util
import * as common from "./util/common";

// --- VSORG (Ghost Expedition) ---
//
// This is a best-effort baseline implementation built from the wm5 proto
// shapes for LoadGhostExpeditionInfo/Targets/Result and the
// GhostExpeditionParticipant table (see prisma/schema.prisma). It has NOT
// been verified against a live client capture, so treat the exact scoring
// numbers and thresholds as a starting point to tune, not as confirmed
// correct values. What IS grounded in the real protocol:
//   - The three RPCs and their request/response field shapes (from wm5.proto)
//   - GHOST_EXPEDITION = 13 on GhostSelectionMethod, used in game.ts's
//     save_game_result to detect an expedition battle and award score there
//
// NOT implemented in this baseline (documented, not silently guessed):
//   - The "wantedCars" / hostage / rescue mechanic. This is a distinct
//     sub-system (bounty targets that award bonus points and can "hold
//     hostage" another player's progress) that needs its own dedicated
//     data model and rules once the real point/threshold values are known.
//     `wantedCars` is returned as an empty array and `rescuers` /
//     `recentWinners` as empty arrays so the client has a well-formed
//     response instead of crashing, but nobody will see wanted-car content.

async function getOrCreateParticipant(ghostExpeditionId: number, carId: number) {
    let participant = await prisma.ghostExpeditionParticipant.findFirst({
        where: { ghostExpeditionId, carId }
    });

    if (!participant) {
        participant = await prisma.ghostExpeditionParticipant.create({
            data: { ghostExpeditionId, carId }
        });
    }

    return participant;
}

export default class GhostExpeditionModule extends Module {
    register(app: Application): void {

        // --- LOAD GHOST EXPEDITION INFO ---
        // Called when entering the VSORG menu - returns the car's current
        // standing in this expedition.
        app.post('/method/load_ghost_expedition_info', async (req, res) => {
            let body = wm.wm5.protobuf.LoadGhostExpeditionInfoRequest.decode(req.body);

            let event = await prisma.ghostExpeditionEvent.findFirst({
                where: { ghostExpeditionId: body.ghostExpeditionId }
            });

            if (!event) {
                console.log(`[VSORG] load_ghost_expedition_info: no event with id ${body.ghostExpeditionId}`);
                let msg = {
                    error: wm.wm5.protobuf.ErrorCode.ERR_NOT_FOUND,
                    localScore: 0,
                };
                common.sendResponse(wm.wm5.protobuf.LoadGhostExpeditionInfoResponse.encode(msg), res);
                return;
            }

            let participant = await getOrCreateParticipant(body.ghostExpeditionId, body.carId);

            let msg = {
                error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
                sugorokuPoint: participant.sugorokuPoint,
                score: participant.score,
                localScore: participant.localScore,
                consecutiveLosses: participant.consecutiveLosses,
                rescuedSugorokuPoint: participant.rescuedSugorokuPoint,
                // Not implemented in this baseline - see module header.
                rescuers: [],
                recentWinners: [],
                aftereventBattledCars: [],
            };

            common.sendResponse(wm.wm5.protobuf.LoadGhostExpeditionInfoResponse.encode(msg), res);
        });

        // --- LOAD GHOST EXPEDITION TARGETS ---
        // Called when picking an opponent to challenge - returns candidate
        // ghost cars from the event's opponent region.
        app.post('/method/load_ghost_expedition_targets', async (req, res) => {
            let body = wm.wm5.protobuf.LoadGhostExpeditionTargetsRequest.decode(req.body);

            let event = await prisma.ghostExpeditionEvent.findFirst({
                where: { ghostExpeditionId: body.ghostExpeditionId }
            });

            if (!event) {
                console.log(`[VSORG] load_ghost_expedition_targets: no event with id ${body.ghostExpeditionId}`);
                let msg = {
                    error: wm.wm5.protobuf.ErrorCode.ERR_NOT_FOUND,
                    candidates: [],
                    wantedCars: [],
                };
                common.sendResponse(wm.wm5.protobuf.LoadGhostExpeditionTargetsResponse.encode(msg), res);
                return;
            }

            // Exclude the requesting car's own owner so you can't be matched
            // against your own car(s).
            let ownCar = await prisma.car.findFirst({ where: { carId: body.carId } });

            let candidateCars = await prisma.car.findMany({
                where: {
                    country: event.opponentCountry,
                    ...(ownCar ? { NOT: { userId: ownCar.userId } } : {}),
                },
                include: { gtWing: true, lastPlayedPlace: true },
                take: 5,
                orderBy: { lastPlayedAt: 'desc' },
            });

            let candidates = candidateCars.map((c) => ({
                car: c,
                nonhuman: false,
                type: wm.wm5.protobuf.GhostType.GHOST_REGION,
            }));

            console.log(`[VSORG] load_ghost_expedition_targets: found ${candidates.length} candidates from ${event.opponentCountry} for expedition ${body.ghostExpeditionId}`);

            let msg = {
                error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
                candidates,
                // Not implemented in this baseline - see module header.
                wantedCars: [],
            };

            common.sendResponse(wm.wm5.protobuf.LoadGhostExpeditionTargetsResponse.encode(msg), res);
        });

        // --- LOAD GHOST EXPEDITION RESULT ---
        // Called after a battle to fetch the car's updated score. Note the
        // request itself carries no result data (just ghostExpeditionId +
        // carId) - the actual score increment happens in game.ts's
        // save_game_result when it sees selectionMethod === GHOST_EXPEDITION,
        // so by the time this is called the participant row is already
        // up to date. This endpoint just reports it back, plus a local
        // leaderboard for this expedition.
        app.post('/method/load_ghost_expedition_result', async (req, res) => {
            let body = wm.wm5.protobuf.LoadGhostExpeditionResultRequest.decode(req.body);

            let participant = await getOrCreateParticipant(body.ghostExpeditionId, body.carId);

            let topParticipants = await prisma.ghostExpeditionParticipant.findMany({
                where: { ghostExpeditionId: body.ghostExpeditionId },
                orderBy: { score: 'desc' },
                take: 10,
                include: { car: true },
            });

            let localRanking = topParticipants.map((p, i) => ({
                rank: i + 1,
                score: p.score,
                car: p.car,
            }));

            let msg = {
                error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
                score: participant.score,
                localScore: participant.localScore,
                localRanking,
            };

            common.sendResponse(wm.wm5.protobuf.LoadGhostExpeditionResultResponse.encode(msg), res);
        });
    }
}
