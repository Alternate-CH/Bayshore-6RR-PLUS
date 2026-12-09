import { Application } from "express";
import { Module } from "../module";
import { prisma } from "..";
import { User } from "@prisma/client";

// Import Proto
import * as wm from "../wmmt/wm5.proto";

// Import Util
import * as common from "./util/common";


export default class TerminalModule extends Module {
    register(app: Application): void {

        // Load terminal information - called when player uses the terminal
        // Request uses userId (not carId) in WMMT5
        app.post('/method/load_terminal_information', async (req, res) => {
            try {
                let body = wm.wm5.protobuf.LoadTerminalInformationRequest.decode(req.body);

                // Look up user to check maxi gold receivable status
                let user = await prisma.user.findFirst({
                    where: { id: body.userId }
                });

                // Check if user has unclaimed maxi gold from terminal
                let maxiGoldReceivable = (user?.maxiGold ?? 0) > 0;

                let msg = {
                    error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
                    maxiGoldReceivable: maxiGoldReceivable,
                    prizeReceivable: false,
                    noticeEntries: [],
                    noticeMessage: [],
                    noticeWindow: [],
                    noticeWindowMessage: [],
                    transferNotice: {
                        needToSeeTransferred: false,
                        needToRenameCar: false,
                        needToRenameTeam: false,
                    },
                    announceFeature: false,
                    freeScratched: user?.lastScratched === 0,
                };

                let message = wm.wm5.protobuf.LoadTerminalInformationResponse.encode(msg);
                common.sendResponse(message, res);
            } catch (e) {
                console.error('load_terminal_information error:', e);
                res.status(500).end();
            }
        });

        // Save terminal result - called when player exits the terminal
        app.post('/method/save_terminal_result', async (req, res) => {
            try {
                let body = wm.wm5.protobuf.SaveTerminalResultRequest.decode(req.body);

                // Update car order if provided
                if (body.carOrder && body.carOrder.length > 0) {
                    await prisma.user.update({
                        where: { id: body.userId },
                        data: { carOrder: body.carOrder }
                    });
                }

                let msg = {
                    error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
                };

                let message = wm.wm5.protobuf.SaveTerminalResultResponse.encode(msg);
                common.sendResponse(message, res);
            } catch (e) {
                console.error('save_terminal_result error:', e);
                res.status(500).end();
            }
        });

        // Load scratch information - called when player enters the scratch menu
        app.post('/method/load_scratch_information', async (req, res) => {
            try {
                let body = wm.wm5.protobuf.LoadScratchInformationRequest.decode(req.body);

                let user = await prisma.user.findFirst({
                    where: { id: body.userId },
                    include: {
                        ScratchSheet: {
                            include: {
                                squares: true
                            }
                        },
                        items: true
                    }
                });

                if (!user) {
                    res.status(404).end();
                    return;
                }

                let msg = {
                    error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
                    scratchSheets: user.ScratchSheet.map(sheet => ({
                        squares: sheet.squares.map(square => ({
                            category: square.category,
                            itemId: square.itemId,
                            earned: square.earned
                        }))
                    })),
                    currentSheet: user.currentSheet,
                    numOfScratched: user.lastScratched,
                    ownedUserItems: user.items.map(item => ({
                        category: item.category,
                        itemId: item.itemId,
                        type: item.type,
                        earnedAt: item.earnedAt
                    })),
                    banacoinsRemain: 999999
                };

                let message = wm.wm5.protobuf.LoadScratchInformationResponse.encode(msg);
                common.sendResponse(message, res);
            } catch (e) {
                console.error('load_scratch_information error:', e);
                res.status(500).end();
            }
        });

        // Save scratch sheet - called when player scratches a square
        app.post('/method/save_scratch_sheet', async (req, res) => {
            try {
                const body = wm.wm5.protobuf.SaveScratchSheetRequest.decode(req.body);
                const userId = Number(body.userId);
                const targetSheet = Number(body.targetSheet);
                const targetSquare = Number(body.targetSquare);

                if (!Number.isInteger(userId) || userId <= 0) {
                    res.status(400).end();
                    return;
                }

                const user = await prisma.user.findUnique({
                    where: { id: userId },
                    include: {
                        ScratchSheet: { include: { squares: { orderBy: { id: 'asc' } } } },
                        items: true
                    }
                });
                if (!user) {
                    const message = wm.wm5.protobuf.SaveScratchSheetResponse.encode({
                        error: wm.wm5.protobuf.ErrorCode.ERR_NOT_FOUND,
                        scratchSheets: [],
                        currentSheet: 0,
                        numOfScratched: 0,
                        banacoinError: wm.wm5.protobuf.BanacoinErrorCode.BC_SUCCESS,
                        banacoinsRemain: 0
                    });
                    common.sendResponse(message, res);
                    return;
                }

                const sheetNo = Number.isInteger(targetSheet) && targetSheet > 0
                    ? targetSheet : user.currentSheet;
                let sheet = user.ScratchSheet.find(value => value.sheetNo === sheetNo);
                if (!sheet) {
                    sheet = await prisma.scratchSheet.create({
                        data: { userId: user.id, sheetNo, squares: { create: [] } },
                        include: { squares: true }
                    });
                }

                const squareIndex = Number.isInteger(targetSquare) && targetSquare >= 0
                    ? targetSquare : -1;
                const square = squareIndex >= 0 ? sheet.squares[squareIndex] : undefined;
                let earnedItem: { category: number; itemId: number } | undefined;
                let scratched = false;

                if (square && !square.earned) {
                    await prisma.scratchSquare.update({
                        where: { id: square.id },
                        data: { earned: true }
                    });
                    earnedItem = { category: square.category, itemId: square.itemId };
                    scratched = true;
                }

                const updatedUser = await prisma.user.update({
                    where: { id: user.id },
                    data: {
                        currentSheet: sheetNo,
                        ...(scratched ? { lastScratched: { increment: 1 } } : {})
                    },
                    include: {
                        ScratchSheet: { include: { squares: { orderBy: { id: 'asc' } } } },
                        items: true
                    }
                });

                const scratchSheets = updatedUser.ScratchSheet.map(value => ({
                    squares: value.squares.map(item => ({
                        category: item.category,
                        itemId: item.itemId,
                        earned: item.earned
                    }))
                }));
                const msg = {
                    error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
                    scratchSheets,
                    currentSheet: updatedUser.currentSheet,
                    numOfScratched: updatedUser.lastScratched,
                    earnedItem,
                    banacoinError: wm.wm5.protobuf.BanacoinErrorCode.BC_SUCCESS,
                    banacoinsRemain: 999999
                };

                console.log(`save_scratch_sheet: user=${user.id}, sheet=${sheetNo}, square=${squareIndex}, scratched=${scratched}`);
                const message = wm.wm5.protobuf.SaveScratchSheetResponse.encode(msg);
                common.sendResponse(message, res);
            } catch (e) {
                console.error('save_scratch_sheet error:', e);
                res.status(500).end();
            }
        });
    }
}