import { prisma } from "../..";

// Import Proto
import { wm } from "../../wmmt/wm.proto";
import wmproto  from "../../wmmt/wm.proto";

// Wangan Tournament Tallying
export async function koshienTallying(body: wm.protobuf.LoadGhostKoshienInfoRequest, periodId: number, ended: boolean)
{
    // Wangan Tournament is still on going
    if(ended === false)
    {
        periodId = periodId - 1;

        // Current day is Qualifying Second and tallying Qualifying First period
        if(periodId === 0)
        {
            console.log('[Wangan Tounament] Tallying data from Qualifying First');

            // Get user that playing Wangan Tournament Qualifying First day
            let gbRecordTally = await prisma.ghostKoshienBattleRecord.findMany({
                where: {
                    koshienId: body.koshienId,
                    periodId: periodId
                },
                orderBy: {
                    result: 'desc'
                }
            });

            let arr = [];

            //gbRecordTally is set
            if(gbRecordTally)
            {
                let top1advantage = null;
                let currentResult = 0;

                for(let i=0; i<gbRecordTally.length; i++)
                {
                    // Get the Top 1 Advantage
                    if(top1advantage === null)
                    {
                        top1advantage = gbRecordTally[i].result;

                        let getTrail = await prisma.ghostKoshienTrail.findFirst({
                            where: {
                                carId: gbRecordTally[i].carId,
                                koshienId: body.koshienId,
                                periodId: periodId
                            }
                        })

                        if(getTrail)
                        {
                            await prisma.ghostKoshienTop1GhostTrail.create({
                                data: {
                                    carId: getTrail.carId,
                                    area: getTrail.area,
                                    ramp: getTrail.ramp,
                                    path: getTrail.path,
                                    trail: getTrail.trail,
                                    koshienId: getTrail.koshienId,
                                    periodId: getTrail.periodId + 1,
                                    playedAt: getTrail.playedAt,
                                    tunePower: getTrail.tunePower,
                                    tuneHandling: getTrail.tuneHandling
                                }
                            })
                        }
                    }

                    // User is lose VS Top 1 Qualifying Ghost (minus advantage like -10 meter)
                    if(top1advantage > 0)
                    {
                        if(gbRecordTally[i].result <= 0)
                        {
                            currentResult = top1advantage + Math.abs(gbRecordTally[i].result);

                            currentResult = -Math.abs(currentResult);
                        }
                        else
                        {
                            currentResult = gbRecordTally[i].result - top1advantage;
                        }
                    }
                    else
                    {
                        currentResult = top1advantage +  Math.abs(gbRecordTally[i].result);

                        currentResult = -Math.abs(currentResult);
                    }

                    // Pushing carId to array
                    arr.push(gbRecordTally[i].carId);

                    // Moving data to Wangan Tournament Tally
                    let data : any = {
                        carId: gbRecordTally[i].carId,
                        result: currentResult,
                        tunePower: gbRecordTally[i].tunePower,
                        tuneHandling: gbRecordTally[i].tuneHandling,
                        koshienId: body.koshienId,
                        periodId: periodId + 1
                    }

                    // Creat the data
                    await prisma.ghostKoshienTally.create({
                        data: data
                    });

                    if(i === 0) {
                        console.log('[Wangan Tournament] Making Wangan Tournament Top 1 Ghost Data');

                        // Create Top 1 ghost data
                        await prisma.ghostKoshienTop1Ghost.create({
                            data: data
                        });
                    }
                }
            }

            // Check if someone is retiring or use cheat engine time up
            let checkPlayRecord = await prisma.ghostKoshienPlayRecord.findMany({
                where: {
                    koshienId: body.koshienId,
                    NOT: {
                        carId: { in: arr }
                    }
                }
            });

            if(checkPlayRecord)
            {
                for(let i=0; i<checkPlayRecord.length; i++)
                {
                    // Moving data to Wangan Tournament Tally
                    let dataLeft : any = {
                        carId: checkPlayRecord[i].carId,
                        result: -9999999,
                        tunePower: 17,
                        tuneHandling: 17,
                        koshienId: body.koshienId,
                        periodId: periodId + 1
                    }

                    // Create the data
                    await prisma.ghostKoshienTally.create({
                        data: dataLeft
                    });
                }
            }
        }
        // Current day is Qualifying Second (and so on..) and tallying Qualifying First (and so on..)
        else
        {
            console.log('[Wangan Tournament] Tallying data from previous Period');

            // Get user that playing Wangan Tournament Qualifying day
            let koshienTally = await prisma.ghostKoshienTally.findMany({
                where: {
                    koshienId: body.koshienId,
                    periodId: periodId
                },
                orderBy: {
                    result: 'desc',
                }
            });

            //gbRecordTally is set
            if(koshienTally)
            {
                let top1advantage = null
                let currentResult = 0;
                for(let i=0; i<koshienTally.length; i++)
                {
                    //Get the Top 1 Advantage
                    if(top1advantage === null)
                    {
                        top1advantage = koshienTally[0].result;

                        let getTrail = await prisma.ghostKoshienTrail.findFirst({
                            where: {
                                carId: koshienTally[0].carId,
                                koshienId: body.koshienId,
                            },
                            orderBy: {
                                playedAt: 'desc'
                            }
                        })

                        if(getTrail)
                        {
                            console.log('[Wangan Tournament] Creating Trail');
                            await prisma.ghostKoshienTop1GhostTrail.create({
                                data: {
                                    carId: getTrail.carId,
                                    area: getTrail.area,
                                    ramp: getTrail.ramp,
                                    path: getTrail.path,
                                    trail: getTrail.trail,
                                    koshienId: getTrail.koshienId,
                                    periodId: periodId + 1,
                                    playedAt: getTrail.playedAt,
                                    tunePower: getTrail.tunePower,
                                    tuneHandling: getTrail.tuneHandling
                                }
                            })
                        }
                    }

                    // Get the Top 1 Advantage
                    if(top1advantage > 0)
                    {
                        if(koshienTally[i].result <= 0)
                        {
                            currentResult = top1advantage + Math.abs(koshienTally[i].result);

                            currentResult = -Math.abs(currentResult);
                        }
                        else
                        {
                            currentResult = koshienTally[i].result - top1advantage;
                        }
                    }
                    else
                    {
                        currentResult = top1advantage +  Math.abs(koshienTally[i].result);

                        currentResult = -Math.abs(currentResult);
                    }

                    // Moving data to Wangan Tournament Tally
                    let data : any = {
                        carId: koshienTally[i].carId,
                        result: currentResult,
                        tunePower: koshienTally[i].tunePower,
                        tuneHandling: koshienTally[i].tuneHandling,
                        koshienId: body.koshienId,
                        periodId: periodId + 1
                    }

                    let checkKoshienTally = await prisma.ghostKoshienTally.findFirst({
                        where: {
                            carId: koshienTally[i].carId,
                            koshienId: body.koshienId,
                        }
                    });

                    if(checkKoshienTally)
                    {
                        // Update the tally data
                        await prisma.ghostKoshienTally.update({
                            where: {
                                dbId: checkKoshienTally?.dbId
                            },
                            data: data
                        });
                    }

                    if(i === 0)
                    {
                        console.log('[Wangan Tournament] Making Wangan Tournament Top 1 Ghost Data');

                        // Create Top 1 ghost data
                        await prisma.ghostKoshienTop1Ghost.create({
                            data: data
                        });
                    }
                }
            }
        }
    }
    // Wangan Tournament is ended
    else
    {
        console.log('[Wangan Tournament] Tallying data for end of Wangan Tournament');

        //Get user that playing Wangan Tournament Qualifying day
        let koshienTally = await prisma.ghostKoshienTally.findMany({
            where: {
                koshienId: body.koshienId,
                periodId: periodId
            },
            orderBy: {
                result: 'desc',
            }
        });

        // gbRecordTally is set
        if(koshienTally)
        {
            let top1advantage = null;
            let currentResult = 0;
            for(let i=0; i<koshienTally.length; i++)
            {
                // Get the Top 1 Advantage
                if(top1advantage === null)
                {
                    top1advantage = koshienTally[0].result;

                    let getTrail = await prisma.ghostKoshienTrail.findFirst({
                        where: {
                            carId: koshienTally[0].carId,
                            koshienId: body.koshienId
                        }
                    })

                    if(getTrail)
                    {
                        await prisma.ghostKoshienTop1GhostTrail.create({
                            data: {
                                carId: getTrail.carId,
                                area: getTrail.area,
                                ramp: getTrail.ramp,
                                path: getTrail.path,
                                trail: getTrail.trail,
                                koshienId: getTrail.koshienId,
                                periodId: 999999999,
                                playedAt: getTrail.playedAt,
                                tunePower: getTrail.tunePower,
                                tuneHandling: getTrail.tuneHandling,
                            }
                        })
                    }
                }

                // Get the Top 1 Advantage
                if(top1advantage > 0)
                {
                    if(koshienTally[i].result <= 0)
                    {
                        currentResult = top1advantage + Math.abs(koshienTally[i].result);

                        currentResult = -Math.abs(currentResult);
                    }
                    else
                    {
                        currentResult = koshienTally[i].result - top1advantage;
                    }
                }
                else
                {
                    currentResult = top1advantage + Math.abs(koshienTally[i].result);

                    currentResult = -Math.abs(currentResult);
                }

                // Moving data to Wangan Tournament Tally
                let data : any = {
                    carId: koshienTally[i].carId,
                    result: currentResult,
                    tunePower: koshienTally[i].tunePower,
                    tuneHandling: koshienTally[i].tuneHandling,
                    koshienId: body.koshienId,
                    periodId: 999999999
                }

                let checkKoshienTally = await prisma.ghostKoshienTally.findFirst({
                    where: {
                        carId: koshienTally[i].carId,
                        koshienId: body.koshienId,
                    }
                });

                if(checkKoshienTally)
                {
                    // Update the tally data
                    await prisma.ghostKoshienTally.update({
                        where: {
                            dbId: checkKoshienTally?.dbId
                        },
                        data: data
                    });
                }

                if(i === 0)
                {
                    console.log('[Wangan Tournament] Making Wangan Tournament Top 1 Ghost Data');

                    // Create Top 1 ghost data
                    await prisma.ghostKoshienTop1Ghost.create({
                        data: data
                    });
                }
            }
        }
    }
}

// Wangan Tournament Koshien Day
export async function koshienChampionDay(body: wm.protobuf.LoadGhostKoshienInfoRequest, koshienId: number, periodId: number)
{
    console.log("[Wangan Tournament] Koshien ID: " + koshienId + " Period ID: " + periodId);
    let isQualified: boolean = false;

    // Get Top 1 qualifying car data
    let koshienTallyRecord = await prisma.ghostKoshienTally.findMany({
        where: {
            koshienId: koshienId,
        },
        orderBy: [
            {
                result: 'desc',
            },
            {
                periodId: 'desc'
            },
        ],
        distinct: ['carId'],
    });

    // Get user ranking
    let resultAdvantage = 0;
    let currentRank = 0;
    let topresult = []
    for(let i=0; i<koshienTallyRecord.length; i++)
    {
        if(koshienTallyRecord[i].carId == body.carId)
        {
            // Get Champion advantage (Current car advantage from qualifying day - Top 1 OCM Ghost advantage from qualifying day)
            resultAdvantage = koshienTallyRecord![i].result
            currentRank = i + 1;
            isQualified = true;
        }
        else
        {
            topresult.push(koshienTallyRecord[i].result);
        }
    }

    let msg: any;
    if(isQualified)
    {
        // Response data
        msg = {
            error: wmproto.wm.protobuf.ErrorCode.ERR_SUCCESS,
            periodId: periodId,
            closed: false,
            topResult: topresult,
            qualified: isQualified,
            result: resultAdvantage,
            rank: currentRank
        };
    }
    // User not yet playing Wangan Tournament Battle Game mode
    else
    {
        // Response data
        msg = {
            error: wmproto.wm.protobuf.ErrorCode.ERR_SUCCESS,
            periodId: periodId,
            closed: false,
            qualified: false ,// if this set to false, user cannot enter OCM Battle game mode
        };
    }

    // Return value
    return { msg }
}

// Wangan Tournament Qualifying First
export async function koshienQualifyingFirst(body: wm.protobuf.LoadGhostKoshienInfoRequest, koshienId: number)
{
    // Get user's available Wangan Tournament Battle Record
    let koshienRecord = await prisma.ghostKoshienPlayRecord.findFirst({
        where: {
            carId: body.carId,
            koshienId: koshienId
        },
        orderBy: {
            dbId: 'desc'
        }
    });

    let isQualified: boolean = true
    let msg: any;

    if(koshienRecord)
    {
        // Get user's ghost battle record versus Top 1 Wangan Tournament ghost
        let gbRecord = await prisma.ghostKoshienBattleRecord.findFirst({
            where: {
                carId: body.carId,
                koshienId: koshienId,
                periodId: 0,
            },
            orderBy: {
                dbId: 'desc',
            }
        });

        if(gbRecord)
        {
            // Response data
            msg = {
                error: wmproto.wm.protobuf.ErrorCode.ERR_SUCCESS,
                periodId: 0,
                closed: false,
                qualified: isQualified,
                result: gbRecord!.result
            };
        }
        // Record not found
        else
        {
            // Response data
            msg = {
                error: wmproto.wm.protobuf.ErrorCode.ERR_SUCCESS,
                periodId: 0,
                closed: false,
                qualified: true, // if this set to false, user cannot enter OCM Battle game mode
            };
        }
    }
    // User not yet playing Wangan Tournament Battle game mode
    else
    {
        // Response data
        msg = {
            error: wmproto.wm.protobuf.ErrorCode.ERR_SUCCESS,
            periodId: 0,
            closed: false,
            qualified: true, // if this set to false, user cannot enter OCM Battle game mode
        };
    }

    return { msg }
}
