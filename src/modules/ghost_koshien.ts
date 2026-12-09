import { Application } from "express";
import { Module } from "module";
import { prisma } from "..";
import { Config } from "../config";

// Import Proto
import * as wm from "../wmmt/wm.proto";

// Import Util
import * as common from "../util/common";
import * as ghost_koshien from "./ghost/ghost_koshien";
import * as ghost_koshien_area from "./ghost/ghost_util/ghost_koshien_area";

export default class GhostModule extends Module {
    register(app: Application): void {

        // Get Ghost Wangan Tournament Ranking
        app.post('/method/load_ghost_koshien_ranking', async (req, res) => {

            //Get the information from the request
            let body = wm.wm.protobuf.LoadGhostKoshienRankingRequest.decode(req.body);

            // Get current date
            let date = Math.floor(new Date().getTime() / 1000);

            // Get Current active Wangan Tournament Event
            let koshienEventDate = await prisma.ghostKoshienEvent.findFirst({
                where: {
                    koshienId: body.koshienId
                }
            });

            // Declare GhostKoshienSchedule
            let koshienSch;
            let msg: any;

            if(koshienEventDate)
            {
                // Creating GhostKoshienSchedule
                koshienSch = wm.wm.protobuf.GhostKoshienSchedule.create({
                    koshienId: koshienEventDate.koshienId,
                    qualifyingFirstPeriodStartAt: koshienEventDate.qualifyingFirstPeriodStartAt,
                    qualifyingFirstPeriodCloseAt: koshienEventDate.qualifyingFirstPeriodCloseAt,
                    qualifyingSecondPeriodStartAt: koshienEventDate.qualifyingSecondPeriodStartAt,
                    qualifyingSecondPeriodCloseAt: koshienEventDate.qualifyingSecondPeriodCloseAt,
                    regionFinalStartAt: koshienEventDate.regionFinalStartAt,
                    regionFinalCloseAt: koshienEventDate.regionFinalCloseAt,
                    koshienStartAt: koshienEventDate.koshienStartAt,
                    koshienCloseAt: koshienEventDate.koshienCloseAt,
                    lengthOfPeriod: koshienEventDate.lengthOfPeriod,
                    lengthOfInterval: koshienEventDate.lengthOfInterval,
                    area: koshienEventDate.area,
                    aftereventStartAt: koshienEventDate.aftereventStartAt,
                    aftereventEndAt: koshienEventDate.aftereventEndAt
                });

                // Get Participant
                let numOfParticipants: number = 0;
                let periodId: number = 0;
                let ownRecord;
                let topRecords: wm.wm.protobuf.LoadGhostKoshienRankingResponse.Entry[] = [];
                let playedShopName = Config.getConfig().shopName;

                // Current date is Koahien Day
                if(koshienEventDate!.koshienStartAt < date && koshienEventDate!.koshienCloseAt > date)
                {
                    console.log('[Wangan Tournament] Current Day: Koshien Day');

                    // Get Current Wangan Tournament Period and All User's Record
                    let koshienparticipant = await prisma.ghostKoshienTally.findMany({
                        where: {
                            koshienId: koshienEventDate!.koshienId,
                        },
                        orderBy: [
                            {
                                result: 'desc'
                            },
                            {
                                periodId: 'desc'
                            }
                        ],
                        include: {
                            car: true
                        },
                        distinct: ["carId"],
                        take: 100
                    });

                    let numOfParticipantsLength = [{ count: 0 }];

                    numOfParticipantsLength = await prisma.$queryRaw`
                            select count(*) as "count" from
                            "GhostKoshienTally" where "koshienId" = ${body.koshienId}`;

                    numOfParticipants = Number(numOfParticipantsLength[0].count);
                    periodId = 0;
                    let ranking = 0;
                    let roundRank;

                    if(numOfParticipants > 0)
                    {
                        periodId = koshienparticipant[0].periodId;

                        for(let i=0; i<koshienparticipant.length; i++)
                        {
                            let koshienGhostrecord = await prisma.ghostKoshienBattleRecord.findFirst({
                                where: {
                                    carId: koshienparticipant[0].carId,
                                    koshienId: koshienEventDate!.koshienId,
                                },
                                select: {
                                    playedShopName: true,
                                    playedAt: true
                                }
                            });

                            if(koshienGhostrecord?.playedShopName !== null && koshienGhostrecord?.playedShopName !== undefined)
                            {
                                playedShopName = koshienGhostrecord.playedShopName;
                            }

                            if(koshienparticipant[i].carId === body.carId && ranking === 0)
                            {
                                // round rank
                                roundRank = wm.wm.protobuf.GhostKoshienRoundRank.create({
                                    roundId: 1,
                                    rank: 74
                                })

                                // User car setting
                                ownRecord = wm.wm.protobuf.LoadGhostKoshienRankingResponse.Entry.create({
                                    rank: i + 1,
                                    result: koshienparticipant[i].result,
                                    regionId: koshienparticipant[i].car.regionId,
                                    placeId: Config.getConfig().placeId,
                                    model: koshienparticipant[i].car.model,
                                    shopName: Config.getConfig().shopName,
                                    playedAt: koshienGhostrecord!.playedAt,
                                    visualModel: koshienparticipant[i].car.visualModel,
                                    defaultColor: koshienparticipant[i].car.defaultColor
                                });

                                ranking++;
                            }

                            // Generate Wangan Tournament Top Records
                            topRecords.push(wm.wm.protobuf.LoadGhostKoshienRankingResponse.Entry.create({
                                rank: i + 1,
                                result: koshienparticipant[i].result,
                                regionId: koshienparticipant[i].car.regionId,
                                placeId: Config.getConfig().placeId,
                                model: koshienparticipant[i].car.model,
                                shopName: Config.getConfig().shopName,
                                playedAt: koshienGhostrecord!.playedAt,
                                visualModel: koshienparticipant[i].car.visualModel,
                                defaultColor: koshienparticipant[i].car.defaultColor
                            }));
                        }

                        if(!(ownRecord))
                        {
                            let koshienPersonalRank = [{ result: 0, position: 0 }];

                            koshienPersonalRank = await prisma.$queryRaw`
                                select "result", "position" from
                                (select *, row_number() over(order by "result" DESC) as "position" from "GhostKoshienTally"
                                where "koshienId" = ${body.koshienId}) "GhostKoshienTally" where "carId" = ${body.carId}`;

                            if(koshienPersonalRank.length > 0)
                            {
                                let userCar = await prisma.car.findFirst({
                                    where: {
                                        carId: body.carId
                                    }
                                });

                                let userPlayedAt = await prisma.ghostKoshienBattleRecord.findFirst({
                                    where: {
                                        carId: body.carId,
                                        koshienId: body.koshienId
                                    },
                                    select: {
                                        playedAt: true
                                    }
                                });

                                let myRank = Number(koshienPersonalRank[0].position);
                                let myResult = Number(koshienPersonalRank[0].result);

                                ownRecord = wm.wm.protobuf.LoadGhostKoshienRankingResponse.Entry.create({
                                    rank: myRank,
                                    result: myResult,
                                    regionId: userCar!.regionId,
                                    placeId: Config.getConfig().placeId,
                                    model: userCar!.model,
                                    shopName: Config.getConfig().shopName,
                                    playedAt: userPlayedAt?.playedAt || 0,
                                    visualModel: userCar!.visualModel,
                                    defaultColor: userCar!.defaultColor
                                });
                            }
                        }
                    }
                }
                // Current date is qualifying first day
                else if(koshienEventDate!.qualifyingFirstPeriodStartAt < date && koshienEventDate!.qualifyingFirstPeriodCloseAt > date)
                {
                    console.log('[Wangan Tournament] Current Day: Qualifying First Day');

                    let koshienparticipant = await prisma.ghostKoshienBattleRecord.findMany({
                        where: {
                            koshienId: koshienEventDate!.koshienId
                        },
                        orderBy: {
                            result: 'desc'
                        },
                        include: {
                            car: true
                        },
                        distinct: ["carId"],
                    });

                    numOfParticipants = koshienparticipant.length;
                    periodId = 0;
                    let ranking = 0;

                    if(numOfParticipants > 0)
                    {
                        for(let i=0; i<numOfParticipants; i++)
                        {
                            if(koshienparticipant[i].carId === body.carId && ranking === 0)
                            {
                                // User car setting
                                ownRecord = wm.wm.protobuf.LoadGhostKoshienRankingResponse.Entry.create({
                                    rank: i + 1,
                                    result: koshienparticipant[i].result,
                                    regionId: koshienparticipant[i].car.regionId,
                                    placeId: Config.getConfig().placeId,
                                    model: koshienparticipant[i].car.model,
                                    shopName: Config.getConfig().shopName,
                                    playedAt: koshienparticipant[i]!.playedAt,
                                    visualModel: koshienparticipant[i].car.visualModel,
                                    defaultColor: koshienparticipant[i].car.defaultColor
                                });

                                ranking++;
                                break;
                            }
                        }
                    }
                }
                // Current date is qualifying second day
                else if(koshienEventDate!.qualifyingSecondPeriodStartAt < date && koshienEventDate!.qualifyingSecondPeriodCloseAt > date)
                {
                    console.log('[Wangan Tournament] Current Day: Qualifying Second Day');

                    let koshienparticipant = await prisma.ghostKoshienBattleRecord.findMany({
                        where: {
                            koshienId: koshienEventDate!.koshienId
                        },
                        orderBy: {
                            result: 'desc'
                        },
                        include: {
                            car: true
                        },
                        distinct: ["carId"],
                    });

                    numOfParticipants = koshienparticipant.length;
                    periodId = 0;
                    let ranking = 0;

                    if(numOfParticipants > 0)
                    {
                        for(let i=0; i<numOfParticipants; i++)
                        {
                            if(koshienparticipant[i].carId === body.carId && ranking === 0)
                            {
                                // User car setting
                                ownRecord = wm.wm.protobuf.LoadGhostKoshienRankingResponse.Entry.create({
                                    rank: i + 1,
                                    result: koshienparticipant[i].result,
                                    regionId: koshienparticipant[i].car.regionId,
                                    placeId: Config.getConfig().placeId,
                                    model: koshienparticipant[i].car.model,
                                    shopName: Config.getConfig().shopName,
                                    playedAt: koshienparticipant[i]!.playedAt,
                                    visualModel: koshienparticipant[i].car.visualModel,
                                    defaultColor: koshienparticipant[i].car.defaultColor
                                });

                                ranking++;
                                break;
                            }
                        }
                    }
                }
                // Region
                else
                {
                    console.log('[Wangan Tournament] Current Day: Region Day');

                    // Get Current Wangan Tournament Period and All User's Record
                    let koshienparticipant = await prisma.ghostKoshienTally.findMany({
                        where: {
                            koshienId: koshienEventDate!.koshienId,
                        },
                        orderBy: [
							{
								result: 'desc'
							},
							{
								periodId: 'desc'
							}   
						],
						include:{
							car: true
						},
						distinct: ["carId"],
						take: 25
                    });

                    let numOfParticipantsLength = [{ count: 0 }];

                    numOfParticipantsLength = await prisma.$queryRaw`
                        select count(*) as "count" from
                        "GhostKoshienTally" where "koshienId" = ${body.koshienId}`;

                    numOfParticipants = Number(numOfParticipantsLength[0].count);
                    periodId = 0;
                    let ranking = 0;

                    if(numOfParticipants > 0)
                    {
                        periodId = koshienparticipant[0].periodId;

                        for(let i=0; i<koshienparticipant.length; i++)
                        {
                            let koshienGhostrecord = await prisma.ghostKoshienBattleRecord.findFirst({
                                where: {
                                    carId: koshienparticipant[0].carId,
                                    koshienId: koshienEventDate!.koshienId,
                                },
                                select: {
                                    playedShopName: true,
                                    playedAt: true
                                }
                            });
                            
                            if(koshienGhostrecord?.playedShopName !== null && koshienGhostrecord?.playedShopName !== undefined)
                            {
                                playedShopName = koshienGhostrecord.playedShopName;
                            }

                            if(koshienparticipant[i].carId === body.carId && ranking === 0)
                            {
                                // User car setting
                                ownRecord = wm.wm.protobuf.LoadGhostKoshienRankingResponse.Entry.create({
                                    rank: i + 1,
                                    result: koshienparticipant[i].result,
                                    regionId: koshienparticipant[i].car.regionId,
                                    placeId: Config.getConfig().placeId,
                                    model: koshienparticipant[i].car.model,
                                    shopName: Config.getConfig().shopName,
                                    playedAt: koshienGhostrecord!.playedAt,
                                    visualModel: koshienparticipant[i].car.visualModel,
                                    defaultColor: koshienparticipant[i].car.defaultColor
                                });

                                ranking++;
                            }

                            // Generate Wangan Tournament Top Records
                            topRecords.push(wm.wm.protobuf.LoadGhostKoshienRankingResponse.Entry.create({
                                rank: i + 1,
                                result: koshienparticipant[i].result,
                                regionId: koshienparticipant[i].car.regionId,
                                placeId: Config.getConfig().placeId,
                                model: koshienparticipant[i].car.model,
                                shopName: Config.getConfig().shopName,
                                playedAt: koshienGhostrecord!.playedAt,
                                visualModel: koshienparticipant[i].car.visualModel,
                                defaultColor: koshienparticipant[i].car.defaultColor
                            }));
                        }

                        if(!(ownRecord))
                        {
                            let koshienPersonalRank = [{ result: 0, position: 0 }];

                            koshienPersonalRank = await prisma.$queryRaw`
                                select "result", "position" from
                                (select *, row_number() over(order by "result" DESC) as "position" from "GhostKoshienTally"
                                where "koshienId" = ${body.koshienId}) "GhostKoshienTally" where "carId" = ${body.carId}`;

                            if(koshienPersonalRank.length > 0)
                            {
                                let userCar = await prisma.car.findFirst({
                                    where: {
                                        carId: body.carId
                                    }
                                });

                                let userPlayedAt = await prisma.ghostKoshienBattleRecord.findFirst({
                                    where: {
                                        carId: body.carId,
                                        koshienId: body.koshienId
                                    },
                                    select: {
                                        playedAt: true
                                    }
                                });

                                let myRank = Number(koshienPersonalRank[0].position);
                                let myResult = Number(koshienPersonalRank[0].result);

                                ownRecord = wm.wm.protobuf.LoadGhostKoshienRankingResponse.Entry.create({
                                    rank: myRank,
                                    result: myResult,
                                    regionId: userCar!.regionId,
                                    placeId: Config.getConfig().placeId,
                                    model: userCar!.model,
                                    shopName: Config.getConfig().shopName,
                                    playedAt: userPlayedAt?.playedAt || 0,
                                    visualModel: userCar!.visualModel,
                                    defaultColor: userCar!.defaultColor
                                });
                            }
                        }
                    }
                }

                // Response data
                msg = {
                    error: wm.wm.protobuf.ErrorCode.ERR_SUCCESS,
                    periodId: periodId,
                    numOfParticipants: numOfParticipants,
                    koshienSchedule: koshienSch,
                    ownRecord: ownRecord,
                    topRecords: topRecords
                }
            }
            else
            {
                // Response data
                msg = {
                    error: wm.wm.protobuf.ErrorCode.ERR_SUCCESS,
                    numOfParticipants: 0,
                }
            }

            // Encode the response
            let message = wm.wm.protobuf.LoadGhostKoshienRankingResponse.encode(msg);

            // Send the response to the client
            common.sendResponse(message, res);
        })

        // Get Wangan Tournament Event info
        app.post('/method/load_ghost_koshien_info', async (req, res) => {

            // Get the request body for the load stamp target request
            let body = wm.wm.protobuf.LoadGhostKoshienInfoRequest.decode(req.body);

            // Get current date
            let date = Math.floor(new Date().getTime() / 1000);

            // Get currently active Wangan Tournament event (query still not complete)
            let koshienEventDate = await prisma.ghostKoshienEvent.findFirst({
                where: {
                    // Qualifying First Period Start At is less than current date
                    qualifyingFirstPeriodStartAt: { lte: date },

                    // Event End is greater than current date
                    koshienCloseAt: { gte:date },
                },
                orderBy: {
                    koshienId: 'desc'
                }
            });

            let msg: any;
            if(koshienEventDate)
            {
                // Check Wangan Tournament Period
                let koshienPeriodCount = await prisma.ghostKoshienPeriod.count({
                    where:{
                        koshienId: koshienEventDate.koshienId
                    }
                });

                if(koshienPeriodCount === 0)
                {
                    console.log('[Wangan Tournament] Calculating how many period(s) are available');

                    let koshienPeriodStartTimestamp = koshienEventDate.koshienStartAt;
                    let koshienPeriodEndTimeStamp = 0;
                    let period = 1;

                    // Count how many period
                    while(koshienPeriodStartTimestamp < koshienEventDate.koshienCloseAt)
                    {
                        // Count period closing timestamp
                        koshienPeriodEndTimeStamp = koshienPeriodStartTimestamp + koshienEventDate.lengthOfPeriod;

                        // koshienPeriodEndTimeStamp is more than koshienPeriodCloseAt
                        if(koshienPeriodEndTimeStamp > koshienEventDate.koshienCloseAt)
                        {
                            koshienPeriodEndTimeStamp = koshienEventDate.koshienCloseAt;
                        }

                        // Insert to table
                        await prisma.ghostKoshienPeriod.create({
                            data: {
                                koshienDbId: koshienEventDate.dbId,
                                koshienId: koshienEventDate.koshienId,
                                periodId: period,
                                startAt: koshienPeriodStartTimestamp,
                                closeAt: koshienPeriodEndTimeStamp
                            }
                        });

                        period++;
                        koshienPeriodStartTimestamp = koshienPeriodEndTimeStamp + koshienEventDate.lengthOfInterval;
                    }

                    // Check the gap between quali first close and quali second start timestamp
                    let checkQualiSecondGap = koshienEventDate.qualifyingSecondPeriodStartAt - koshienEventDate.qualifyingFirstPeriodCloseAt;
                    if(checkQualiSecondGap < 3600)
                    {
                        let changeTime = koshienEventDate.qualifyingSecondPeriodStartAt - 3600;
                        await prisma.ghostKoshienEvent.update({
                            where: {
                                dbId: koshienEventDate.dbId
                            },
                            data: {
                                qualifyingFirstPeriodCloseAt: changeTime
                            }
                        })
                    }

                    // Check the gap between quali second close and region final start timestamp
                    let checkQualiRegionGap = koshienEventDate.regionFinalStartAt - koshienEventDate.qualifyingSecondPeriodCloseAt;
                    if(checkQualiRegionGap < 3600)
                    {
                        let changeTime = koshienEventDate.regionFinalStartAt - 3600;
                        await prisma.ghostKoshienEvent.update({
                            where: {
                                dbId: koshienEventDate.dbId
                            },
                            data: {
                                qualifyingSecondPeriodCloseAt: changeTime
                            }
                        })
                    }

                    // Check the gap between region final close and koshien start timestamp
                    let checkQualiKoshienGap = koshienEventDate.koshienStartAt - koshienEventDate.regionFinalCloseAt;
                    if(checkQualiKoshienGap < 3600)
                    {
                        let changeTime = koshienEventDate.koshienStartAt - 3600;
                        await prisma.ghostKoshienEvent.update({
                            where: {
                                dbId: koshienEventDate.dbId
                            },
                            data: {
                                regionFinalCloseAt: changeTime
                            }
                        })
                    }

                    console.log('[Wangan Tournament] Calculating Period Complete!');
                }

                // Current date is Champion Day
                if(koshienEventDate!.koshienStartAt < date && koshienEventDate!.koshienCloseAt > date)
                {
                    console.log('[Wangan Tournament] Current Wangan Tournament Day: Champion Day');

                    // Get Current Wangan Tournament Period
                    let koshienCurrentPeriod = await prisma.ghostKoshienPeriod.findFirst({
                        where: {
                            koshienDbId: koshienEventDate!.dbId,
                            koshienId: koshienEventDate!.koshienId,
                            startAt:
                            {
                                lte: date, // koshienStartAt is less than current date
                            },
                            closeAt:
                            {
                                gte: date, // koshienStartAt is greater than current date
                            }
                        }
                    });

                    if(koshienCurrentPeriod)
                    {
                        // Get Wangan Tournament Tally Count
                        let koshienTallyCount = await prisma.ghostKoshienTally.count({
                            where: {
                                koshienId: koshienCurrentPeriod.koshienId,
                                periodId: koshienCurrentPeriod.periodId
                            },
                            orderBy: {
                                periodId: 'desc'
                            }
                        });

                        // If not yet tallying
                        if(koshienTallyCount === 0)
                        {
                            await ghost_koshien.koshienTallying(body, koshienCurrentPeriod.periodId, false);

                            // Completed
                            console.log('[Wangan Tournament] Tally Completed!');
                        }

                        // Get Champion Day Event Data for the car
                        let koshienChampionDay = await ghost_koshien.koshienChampionDay(body, koshienCurrentPeriod!.koshienId, koshienCurrentPeriod!.periodId);

                        // Response Data
                        msg = koshienChampionDay.msg;
                    }
                    else
                    {
                        // Response data
                        msg = {
                            error: wm.wm.protobuf.ErrorCode.ERR_SUCCESS,
                            closed: true,
                            qualified: false, // if this set to false, user cannot enter OCM Battle game mode
                        };
                    }
                }
                // Current date is Wangan Tournament qualifying first day
                else if(koshienEventDate!.qualifyingFirstPeriodStartAt < date && koshienEventDate!.qualifyingFirstPeriodCloseAt > date)
                {
                    console.log('[Wangan Tournament] Current Wangan Tournament Day: Qualifying First Day');

                    // Get Champion Day Event Data for the car
                    let koshienChampionDay = await ghost_koshien.koshienQualifyingFirst(body, koshienEventDate.koshienId);

                    // Response Data
                    msg = koshienChampionDay.msg;
                }
                // Current date is Wangan Tournament qualifying second day
                else if(koshienEventDate!.qualifyingSecondPeriodStartAt < date && koshienEventDate!.qualifyingSecondPeriodCloseAt > date)
                {
                    console.log('[Wangan Tournament] Current Wangan Tournament Day: Qualifying Second Day');

                    // Get Champion Day Event Data for the car
                    let koshienChampionDay = await ghost_koshien.koshienQualifyingFirst(body, koshienEventDate.koshienId);

                    // Response Data
                    msg = koshienChampionDay.msg;
                }
                // Current date is Wangan Tournament region day
                else if(koshienEventDate!.regionFinalStartAt < date && koshienEventDate!.regionFinalCloseAt > date)
                {
                    console.log('[Wangan Tournament] Current Wangan Tournament Day: Region Day');

                    // Get Champion Day Event Data for the car
                    let koshienChampionDay = await ghost_koshien.koshienQualifyingFirst(body, koshienEventDate.koshienId);

                    // Response Data
                    msg = koshienChampionDay.msg;
                }
                // Wangan Tournament has ended
                else if(koshienEventDate!.aftereventStartAt < date && koshienEventDate!.aftereventEndAt > date)
                {
                    console.log('[Wangan Tournament] Current Wangan Tournament Dat: After Event Day');

                    // Tallying
                    // Get Currnt Wangan Tournament Period
                    let koshienCurrentPeriod = await prisma.ghostKoshienPeriod.findFirst({
                        where: {
                            koshienId: koshienEventDate!.koshienId
                        },
                        orderBy: {
                            periodId: 'desc'
                        }
                    });

                    if(koshienCurrentPeriod)
                    {
                        // Get Wangan Tournament Tally Count
                        let koshienTallyCount = await prisma.ghostKoshienTally.count({
                            where: {
                                koshienId: koshienCurrentPeriod.koshienId,
                                periodId: 999999999
                            },
                            orderBy: {
                                periodId: 'desc'
                            }
                        });

                        // If not yet tallying
                        if(koshienTallyCount === 0)
                        {
                            console.log('[Wangan Tournament] Tallying');

                            await ghost_koshien.koshienTallying(body, koshienCurrentPeriod.periodId, true);

                            // Completed
                            console.log('[Wangan Tournament] Last Tally Completed!');
                        }
                    }

                    // Response data
                    msg = {
                        error: wm.wm.protobuf.ErrorCode.ERR_SUCCESS,
                        closed: true
                    };
                }
                else
                {
                    // Response data
                    msg = {
                        error: wm.wm.protobuf.ErrorCode.ERR_SUCCESS,
                        closed: true
                    };
                }
            }
            // No Wangan Tournament Event
            else
            {
                msg = {
                    error: wm.wm.protobuf.ErrorCode.ERR_SUCCESS,
                    closed: true
                };
            }

            // Encode the response
            let message = wm.wm.protobuf.LoadGhostKoshienInfoResponse.encode(msg);

            // Send the response to the client
            common.sendResponse(message, res);
        })

        // Get the Top 1 Wangan Tournament for qualifying day and champion day (this still not completed)
        app.get('/resource/ghost_koshien_target', async (req, res) => {
            
            // Get url query parameter (koshien_id)
            let koshien_id = Number(req.query.koshien_id);

            // Calling Wangan Tournament Area function (BASE_PATH/src/util/games/games_util/ghost_koshien.ts)
            let koshienArea = await ghost_koshien_area.koshienArea(koshien_id);

            // Set the calue from koshienArea
            let areaVal: number = koshienArea.areaVal;
            let rampVal: number = koshienArea.rampVal;
            let pathVal: number = koshienArea.pathVal;

            // Get url query parameter (period_id)
            let period_id = Number(req.query.period_id);

            // Get current date
            let date = Math.floor(new Date().getTime() / 1000);

            // Get currently active Wangan Tournament Event
            let koshienEventDate = await prisma.ghostKoshienEvent.findFirst({
                where: {
                    // qualifyingFirstPeriodStartAt is less than current date
                    qualifyingFirstPeriodStartAt: { lte: date },

                    // afterevnetEndAt is greater than current date
                    aftereventEndAt: { gte: date },
                },
                orderBy: {
                    koshienId: 'desc'
                }
            });

            if(!(koshienEventDate))
            {
                koshienEventDate = await prisma.ghostKoshienEvent.findFirst({
                    orderBy: {
                        koshienId: 'desc'
                    },
                });
            }

            // Declare variable for Top 1 Wangan Tournament Ghost
            let ghostCars: wm.wm.protobuf.GhostCar;
            let ghostTypes;
            let cars: wm.wm.protobuf.ICar | null;
            let playedPlace = wm.wm.protobuf.Place.create({
                placeId: Config.getConfig().placeId,
                regionId: Config.getConfig().regionId,
                shopName: Config.getConfig().shopName,
                country: Config.getConfig().country
            });
            let koshienSchedule;

            // Get default trail id
            let ghostTrailId = 0;

            // Current date is Wangan Tournament Champion Day
            if(koshienEventDate!.koshienStartAt < date && koshienEventDate!.koshienCloseAt > date)
            {
                console.log('[Wangan Tournament] Current Wangan Tournament Day: Champion Day');

                // Get Top 1 qualifying car data
                let koshienTallyRecord = await prisma.ghostKoshienTop1Ghost.findFirst({
                    where: {
                        koshienId: 999999999,
                        periodId: 0,
                    },
                    orderBy: {
                        result: 'desc'
                    },
                });

                // Get Top 1 qualifying ghost trail id
                let checkGhostTrail = await prisma.ghostKoshienTop1GhostTrail.findFirst({
                    where: {
                        carId: 999999999,
                        koshienId: koshienEventDate!.koshienId,
                        periodId: 0,
                    },
                    orderBy: {
                        playedAt: 'desc'
                    },
                });

                let playerPlace = wm.wm.protobuf.Place.create({ 
                    placeId: Config.getConfig().placeId,
                    regionId: Config.getConfig().koshienChampionsCustomCars.regionId,
                    shopName: Config.getConfig().shopName,
                    country: Config.getConfig().koshienChampionsCustomCars.country
                });

                // Generate default Koshien car data
				cars = wm.wm.protobuf.Car.create({ 
					carId: Config.getConfig().koshienChampionsCustomCars.carId, // Don't change this
                    name: Config.getConfig().koshienChampionsCustomCars.name,
					regionId: Config.getConfig().koshienChampionsCustomCars.regionId, // MAC (福井)
					manufacturer: Config.getConfig().koshienChampionsCustomCars.manufacturer, // TOYOTA
					model: Config.getConfig().koshienChampionsCustomCars.model, // AE86
					visualModel: Config.getConfig().koshienChampionsCustomCars.visualModel, // AE86
					defaultColor: Config.getConfig().koshienChampionsCustomCars.defaultColor,
					customColor: Config.getConfig().koshienChampionsCustomCars.customColor,
					wheel: Config.getConfig().koshienChampionsCustomCars.wheel,
					wheelColor: Config.getConfig().koshienChampionsCustomCars.wheelColor,
					aero: Config.getConfig().koshienChampionsCustomCars.aero,
					bonnet: Config.getConfig().koshienChampionsCustomCars.bonnet,
					wing: Config.getConfig().koshienChampionsCustomCars.wing,
					mirror: Config.getConfig().koshienChampionsCustomCars.mirror,
					neon: Config.getConfig().koshienChampionsCustomCars.neon,
					trunk: Config.getConfig().koshienChampionsCustomCars.trunk,
					plate: Config.getConfig().koshienChampionsCustomCars.plate,
					plateColor: Config.getConfig().koshienChampionsCustomCars.plateColor,
					plateNumber: Config.getConfig().koshienChampionsCustomCars.plateNumber,
					customFrame: Config.getConfig().koshienChampionsCustomCars.customFrame,
					tunePower: Config.getConfig().OCMArea_or_KoshienAreaTunePowerAndTuneHandling.tunePower,
					tuneHandling: Config.getConfig().OCMArea_or_KoshienAreaTunePowerAndTuneHandling.tuneHandling,
					rivalMarker: Config.getConfig().koshienChampionsCustomCars.rivalMarker,
					aura: Config.getConfig().koshienChampionsCustomCars.aura,
					windowSticker: Config.getConfig().koshienChampionsCustomCars.windowSticker,
					windowStickerString: Config.getConfig().koshienChampionsCustomCars.windowStickerString,
					windowStickerFont: Config.getConfig().koshienChampionsCustomCars.windowStickerFont,
                    windowDecoration:Config.getConfig().koshienChampionsCustomCars.windowDecoration,
					title: Config.getConfig().koshienChampionsCustomCars.title,
					level: Config.getConfig().koshienChampionsCustomCars.level, // Hexa S
					lastPlayedAt: Config.getConfig().koshienChampionsCustomCars.lastPlayedAt,
					country: Config.getConfig().koshienChampionsCustomCars.country,
					lastPlayedPlace: playerPlace
				});

                // Set Ghost stuff Value
                ghostTrailId = Config.getConfig().setKoshienArea.ghostTrailId;
                areaVal = Config.getConfig().setKoshienArea.areaVal;
				rampVal = Config.getConfig().setKoshienArea.rampVal;
				pathVal = Config.getConfig().setKoshienArea.pathVal;
				ghostTypes = wm.wm.protobuf.GhostType.GHOST_NORMAL;
                
            }
            // Current date is Wangan Tournament Qualifying First Day
            else if(koshienEventDate!.qualifyingFirstPeriodStartAt < date && koshienEventDate!.qualifyingFirstPeriodCloseAt > date)
            {
                console.log('[Wangan Tournament] Current Wangan Tournament Day: Qualifying First Day');

                // Get the default ghost trail
                let checkGhostTrail = await prisma.ghostKoshienTop1GhostTrail.findFirst({
                    where: {
                        carId: 999999999,
                        koshienId: koshienEventDate!.koshienId,
                        periodId: 0,
                    },
                    orderBy: {
                        playedAt: 'desc'
                    }
                });

                let playerPlace = wm.wm.protobuf.Place.create({ 
                    placeId: Config.getConfig().placeId,
                    regionId: Config.getConfig().koshienQualifyingCustomCars.regionId,
                    shopName: Config.getConfig().shopName,
                    country: Config.getConfig().koshienQualifyingCustomCars.country
                });

                // Generate default Koshien car data
				cars = wm.wm.protobuf.Car.create({ 
					carId: Config.getConfig().koshienQualifyingCustomCars.carId, // Don't change this
                    name: Config.getConfig().koshienQualifyingCustomCars.name,
					regionId: Config.getConfig().koshienQualifyingCustomCars.regionId, // MAC (福井)
					manufacturer: Config.getConfig().koshienQualifyingCustomCars.manufacturer, // TOYOTA
					model: Config.getConfig().koshienQualifyingCustomCars.model, // AE86
					visualModel: Config.getConfig().koshienQualifyingCustomCars.visualModel, // AE86
					defaultColor: Config.getConfig().koshienQualifyingCustomCars.defaultColor,
					customColor: Config.getConfig().koshienQualifyingCustomCars.customColor,
					wheel: Config.getConfig().koshienQualifyingCustomCars.wheel,
					wheelColor: Config.getConfig().koshienQualifyingCustomCars.wheelColor,
					aero: Config.getConfig().koshienQualifyingCustomCars.aero,
					bonnet: Config.getConfig().koshienQualifyingCustomCars.bonnet,
					wing: Config.getConfig().koshienQualifyingCustomCars.wing,
					mirror: Config.getConfig().koshienQualifyingCustomCars.mirror,
					neon: Config.getConfig().koshienQualifyingCustomCars.neon,
					trunk: Config.getConfig().koshienQualifyingCustomCars.trunk,
					plate: Config.getConfig().koshienQualifyingCustomCars.plate,
					plateColor: Config.getConfig().koshienQualifyingCustomCars.plateColor,
					plateNumber: Config.getConfig().koshienQualifyingCustomCars.plateNumber,
					customFrame: Config.getConfig().koshienQualifyingCustomCars.customFrame,
					tunePower: Config.getConfig().OCMArea_or_KoshienAreaTunePowerAndTuneHandling.tunePower,
					tuneHandling: Config.getConfig().OCMArea_or_KoshienAreaTunePowerAndTuneHandling.tuneHandling,
					rivalMarker: Config.getConfig().koshienQualifyingCustomCars.rivalMarker,
					aura: Config.getConfig().koshienQualifyingCustomCars.aura,
					windowSticker: Config.getConfig().koshienQualifyingCustomCars.windowSticker,
					windowStickerString: Config.getConfig().koshienQualifyingCustomCars.windowStickerString,
					windowStickerFont: Config.getConfig().koshienQualifyingCustomCars.windowStickerFont,
					title: Config.getConfig().koshienQualifyingCustomCars.title,
					level: Config.getConfig().koshienQualifyingCustomCars.level, // Hexa S
					lastPlayedAt: Config.getConfig().koshienQualifyingCustomCars.lastPlayedAt,
					country: Config.getConfig().koshienQualifyingCustomCars.country,
					lastPlayedPlace: playerPlace
				});

                // Set Ghost stuff Value
                ghostTrailId = Config.getConfig().setKoshienArea.ghostTrailId;
                areaVal = Config.getConfig().setKoshienArea.areaVal;
				rampVal = Config.getConfig().setKoshienArea.rampVal;
				pathVal = Config.getConfig().setKoshienArea.pathVal;
				ghostTypes = wm.wm.protobuf.GhostType.GHOST_NORMAL;
            }
            // Current date is Wangan Tournament Qualifying Second Day
            else if(koshienEventDate!.qualifyingSecondPeriodStartAt < date && koshienEventDate!.qualifyingSecondPeriodCloseAt > date)
            {
                console.log('[Wangan Tournament] Current Wangan Tournament Day: Qualifying Second Day');

                // Get the default ghost trail
                let checkGhostTrail = await prisma.ghostKoshienTop1GhostTrail.findFirst({
                    where: {
                        carId: 999999999,
                        koshienId: koshienEventDate!.koshienId,
                        periodId: 0,
                    },
                    orderBy: {
                        playedAt: 'desc'
                    }
                });

                let playerPlace = wm.wm.protobuf.Place.create({ 
                    placeId: Config.getConfig().placeId,
                    regionId: Config.getConfig().koshienQualifyingCustomCars.regionId,
                    shopName: Config.getConfig().shopName,
                    country: Config.getConfig().koshienQualifyingCustomCars.country
                });

                // Generate default Koshien car data
				cars = wm.wm.protobuf.Car.create({ 
					carId: Config.getConfig().koshienQualifyingCustomCars.carId, // Don't change this
                    name: Config.getConfig().koshienQualifyingCustomCars.name,
					regionId: Config.getConfig().koshienQualifyingCustomCars.regionId, // MAC (福井)
					manufacturer: Config.getConfig().koshienQualifyingCustomCars.manufacturer, // TOYOTA
					model: Config.getConfig().koshienQualifyingCustomCars.model, // AE86
					visualModel: Config.getConfig().koshienQualifyingCustomCars.visualModel, // AE86
					defaultColor: Config.getConfig().koshienQualifyingCustomCars.defaultColor,
					customColor: Config.getConfig().koshienQualifyingCustomCars.customColor,
					wheel: Config.getConfig().koshienQualifyingCustomCars.wheel,
					wheelColor: Config.getConfig().koshienQualifyingCustomCars.wheelColor,
					aero: Config.getConfig().koshienQualifyingCustomCars.aero,
					bonnet: Config.getConfig().koshienQualifyingCustomCars.bonnet,
					wing: Config.getConfig().koshienQualifyingCustomCars.wing,
					mirror: Config.getConfig().koshienQualifyingCustomCars.mirror,
					neon: Config.getConfig().koshienQualifyingCustomCars.neon,
					trunk: Config.getConfig().koshienQualifyingCustomCars.trunk,
					plate: Config.getConfig().koshienQualifyingCustomCars.plate,
					plateColor: Config.getConfig().koshienQualifyingCustomCars.plateColor,
					plateNumber: Config.getConfig().koshienQualifyingCustomCars.plateNumber,
					customFrame: Config.getConfig().koshienQualifyingCustomCars.customFrame,
					tunePower: Config.getConfig().OCMArea_or_KoshienAreaTunePowerAndTuneHandling.tunePower,
					tuneHandling: Config.getConfig().OCMArea_or_KoshienAreaTunePowerAndTuneHandling.tuneHandling,
					rivalMarker: Config.getConfig().koshienQualifyingCustomCars.rivalMarker,
					aura: Config.getConfig().koshienQualifyingCustomCars.aura,
					windowSticker: Config.getConfig().koshienQualifyingCustomCars.windowSticker,
					windowStickerString: Config.getConfig().koshienQualifyingCustomCars.windowStickerString,
					windowStickerFont: Config.getConfig().koshienQualifyingCustomCars.windowStickerFont,
					title: Config.getConfig().koshienQualifyingCustomCars.title,
					level: Config.getConfig().koshienQualifyingCustomCars.level, // Hexa S
					lastPlayedAt: Config.getConfig().koshienQualifyingCustomCars.lastPlayedAt,
					country: Config.getConfig().koshienQualifyingCustomCars.country,
					lastPlayedPlace: playerPlace
				});

                // Set Ghost stuff Value
                ghostTrailId = Config.getConfig().setKoshienArea.ghostTrailId;
                areaVal = Config.getConfig().setKoshienArea.areaVal;
				rampVal = Config.getConfig().setKoshienArea.rampVal;
				pathVal = Config.getConfig().setKoshienArea.pathVal;
				ghostTypes = wm.wm.protobuf.GhostType.GHOST_NORMAL;
            }
            // Current date is Wangan Tournament Region Day
            else if(koshienEventDate!.regionFinalStartAt < date && koshienEventDate!.regionFinalCloseAt > date)
            {
                console.log('[Wangan Tournament] Current Wangan Tournament Day: Qualifying First Day');

                // Get the default ghost trail
                let checkGhostTrail = await prisma.ghostKoshienTop1GhostTrail.findFirst({
                    where: {
                        carId: 999999999,
                        koshienId: koshienEventDate!.koshienId,
                        periodId: 0,
                    },
                    orderBy: {
                        playedAt: 'desc'
                    }
                });

                let playerPlace = wm.wm.protobuf.Place.create({ 
                    placeId: Config.getConfig().placeId,
                    regionId: Config.getConfig().koshienRegionFinalsCustomCars.regionId,
                    shopName: Config.getConfig().shopName,
                    country: Config.getConfig().koshienRegionFinalsCustomCars.country
                });

                // Generate default Koshien car data
				cars = wm.wm.protobuf.Car.create({ 
					carId: Config.getConfig().koshienRegionFinalsCustomCars.carId, // Don't change this
                    name: Config.getConfig().koshienRegionFinalsCustomCars.name,
					regionId: Config.getConfig().koshienRegionFinalsCustomCars.regionId, // MAC (福井)
					manufacturer: Config.getConfig().koshienRegionFinalsCustomCars.manufacturer, // TOYOTA
					model: Config.getConfig().koshienRegionFinalsCustomCars.model, // AE86
					visualModel: Config.getConfig().koshienRegionFinalsCustomCars.visualModel, // AE86
					defaultColor: Config.getConfig().koshienRegionFinalsCustomCars.defaultColor,
					customColor: Config.getConfig().koshienRegionFinalsCustomCars.customColor,
					wheel: Config.getConfig().koshienRegionFinalsCustomCars.wheel,
					wheelColor: Config.getConfig().koshienRegionFinalsCustomCars.wheelColor,
					aero: Config.getConfig().koshienRegionFinalsCustomCars.aero,
					bonnet: Config.getConfig().koshienRegionFinalsCustomCars.bonnet,
					wing: Config.getConfig().koshienRegionFinalsCustomCars.wing,
					mirror: Config.getConfig().koshienRegionFinalsCustomCars.mirror,
					neon: Config.getConfig().koshienRegionFinalsCustomCars.neon,
					trunk: Config.getConfig().koshienRegionFinalsCustomCars.trunk,
					plate: Config.getConfig().koshienRegionFinalsCustomCars.plate,
					plateColor: Config.getConfig().koshienRegionFinalsCustomCars.plateColor,
					plateNumber: Config.getConfig().koshienRegionFinalsCustomCars.plateNumber,
					customFrame: Config.getConfig().koshienRegionFinalsCustomCars.customFrame,
					tunePower: Config.getConfig().OCMArea_or_KoshienAreaTunePowerAndTuneHandling.tunePower,
					tuneHandling: Config.getConfig().OCMArea_or_KoshienAreaTunePowerAndTuneHandling.tuneHandling,
					rivalMarker: Config.getConfig().koshienRegionFinalsCustomCars.rivalMarker,
					aura: Config.getConfig().koshienRegionFinalsCustomCars.aura,
					windowSticker: Config.getConfig().koshienRegionFinalsCustomCars.windowSticker,
					windowStickerString: Config.getConfig().koshienRegionFinalsCustomCars.windowStickerString,
					windowStickerFont: Config.getConfig().koshienRegionFinalsCustomCars.windowStickerFont,
					title: Config.getConfig().koshienRegionFinalsCustomCars.title,
					level: Config.getConfig().koshienRegionFinalsCustomCars.level, // Hexa S
					lastPlayedAt: Config.getConfig().koshienRegionFinalsCustomCars.lastPlayedAt,
					country: Config.getConfig().koshienRegionFinalsCustomCars.country,
					lastPlayedPlace: playerPlace
				});

                // Set Ghost stuff Value
                ghostTrailId = Config.getConfig().setKoshienArea.ghostTrailId;
                areaVal = Config.getConfig().setKoshienArea.areaVal;
				rampVal = Config.getConfig().setKoshienArea.rampVal;
				pathVal = Config.getConfig().setKoshienArea.pathVal;
				ghostTypes = wm.wm.protobuf.GhostType.GHOST_NORMAL;
            }
            else if(koshienEventDate!.aftereventStartAt < date && koshienEventDate!.aftereventEndAt > date)
            {
                // TODO: Actual stuff here
            	// This is literally just bare-bones so the shit boots
            }
            else
            {
                console.log('[Wangan Tournament] Wangan Tournament has ended');

                // Get Top 1 qualifying car data
                let koshienTallyRecord = await prisma.ghostKoshienTop1Ghost.findFirst({
                    where: {
                        koshienId: koshien_id,
                        periodId: 999999999
                    },
                    orderBy: {
                        result: 'desc'
                    },
                });

                // Get Top 1 qualitfying ghost trail id
                let checkGhostTrail = await prisma.ghostKoshienTop1GhostTrail.findFirst({
                    where: {
                        koshienId: koshien_id,
                        periodId: 999999999,
                    },
                    orderBy: {
                        playedAt: 'desc'
                    },
                });

                // Top 1 Wangan Tournament Ghost trail data available
                if(checkGhostTrail)
                {
                    //Get the Top 1 Wangan Tournament car data
                    cars = await prisma.car.findFirst({
                        where: {
                            carId: checkGhostTrail!.carId
                        },
                        include: {
                            gtWing: true,
                            lastPlayedPlace: true
                        }
                    });

                    // Set the tunePower used when playing ghost crown
                    cars!.tunePower = koshienTallyRecord!.tunePower;

                    // Set the tuneHandling used when playing ghost crown
                    cars!.tuneHandling = koshienTallyRecord!.tuneHandling;

                    // Set Ghost stuff Value
                    cars!.lastPlayedAt = checkGhostTrail.playedAt;
                    ghostTrailId = checkGhostTrail.dbId!;
					ghostTypes = wm.wm.protobuf.GhostType.GHOST_NORMAL;

                    let checkShopName = await prisma.ghostKoshienBattleRecord.findFirst({
                        where: {
                            carId: checkGhostTrail!.carId,
                            koshienId: koshien_id
                        },
                        select: {
                            playedShopName: true
                        }
                    })

                    if(checkShopName)
                    {
                        cars!.lastPlayedPlace!.shopName = checkShopName.playedShopName;
                    }

                    let koshienEventDate = await prisma.ghostKoshienEvent.findFirst({
                        where: {
                            koshienId: koshien_id
                        }
                    });

                    if(koshienEventDate)
                    {
                        // Creating GhostKoshienSchedule
                        koshienSchedule = wm.wm.protobuf.GhostKoshienSchedule.create({

                            // Koshien ID
                            koshienId: koshienEventDate.koshienId,

                            // Qualifying First Start Timestamp
                            qualifyingFirstPeriodStartAt: koshienEventDate.qualifyingFirstPeriodStartAt,

                            // Qualifying First Close Timestamp
                            qualifyingFirstPeriodCloseAt: koshienEventDate.qualifyingFirstPeriodCloseAt,

                            // Qualifying Second Start Timestamp
                            qualifyingSecondPeriodStartAt: koshienEventDate.qualifyingSecondPeriodStartAt,

                            // Qualifying Second Close Timestamp
                            qualifyingSecondPeriodCloseAt: koshienEventDate.qualifyingSecondPeriodCloseAt,

                            // Region Start Timestamp
                            regionFinalStartAt: koshienEventDate.regionFinalStartAt,

                            // Region Close Timestamp
                            regionFinalCloseAt: koshienEventDate.regionFinalCloseAt,

                            // Koshien Start Timestamp
                            koshienStartAt: koshienEventDate.koshienStartAt,

                            // Koshien Close Timestamp
                            koshienCloseAt: koshienEventDate.koshienCloseAt,

                            // Length of Period
                            lengthOfPeriod: koshienEventDate.lengthOfPeriod,

                            // Length of Interval
                            lengthOfInterval: koshienEventDate.lengthOfInterval,

                            // area
                            area: koshienEventDate.area,

                            // After Event Start Timestamp
                            aftereventStartAt: koshienEventDate.aftereventStartAt,

                            // After Event End Timestamp
                            aftereventEndAt: koshienEventDate.aftereventEndAt
                        });
                    }
                }
            }

            // Push the Top 1 Wangan Tournament ghost car data
            ghostCars = wm.wm.protobuf.GhostCar.create({
                car: cars!,
                area: areaVal,
                ramp: rampVal,
                path: pathVal,
                nonhuman: false,
                type: ghostTypes,
                trailId: ghostTrailId,
            });

            // ParticipatingShop
            let shopGhost = wm.wm.protobuf.Place.create({ 
                placeId: Config.getConfig().placeId,
                regionId: Config.getConfig().koshienQualifyingCustomCars.regionId,
                shopName: Config.getConfig().shopName,
                country: Config.getConfig().koshienQualifyingCustomCars.country
            });

            // Response data
            let msg = {
                error: wm.wm.protobuf.ErrorCode.ERR_SUCCESS,
                koshienId: koshien_id,
                ghostCar: ghostCars,
                trailId: ghostTrailId,
                updatedAt: date,
                koshienPeriodId: period_id,
                regionId: 20,
                participantShop: shopGhost,
            };

            // Encode the rsponse
            let message = wm.wm.protobuf.GhostKoshienTarget.encode(msg);

            // Send the response to the client
            common.sendResponse(message,res);
        });

        // Get Participating Shop
        app.get('/resource/ghost_koshien_participating_shop', async (req, res) => {

            // Get url query parameter [For Participating Shop]
            let pKoshienId = Number(req.query.koshien_id);
            let pPlaceId = String(req.query.place_id);
            let pRoundId = Number(req.query.round_id);

            // Query someting
            let placeIdInfo = await prisma.placeList.findFirst({
                where: {
                    placeId : pPlaceId,
                }
            });

            let roundIdInfo = [
                wm.wm.protobuf.GhostKoshienRoundRank.create({
                    roundId: pRoundId,
                    rank: 5
                })
            ];

            let participantShop = [
                wm.wm.protobuf.GhostKoshienParticipatingShop.ParticipantShop.create({
                    name: placeIdInfo!.shopName,
                    regionId: placeIdInfo!.regionId
                }),
            ];

            let msg = {
                koshienId: pKoshienId,
                roundRank: roundIdInfo,
                participantShop: participantShop,
            };

            // Encode the response
            let message = wm.wm.protobuf.GhostKoshienParticipatingShop.encode(msg);

            // Send the response to the client
            common.sendResponse(message, res);
        });
    }
}