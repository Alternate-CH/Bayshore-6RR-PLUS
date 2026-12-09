import { prisma } from "../..";
import { Config } from "../../config";

// Import Proto
import * as wm from "../../wmmt/wm.proto";


// Get Competition (OCM) Schedule
export async function competitionSchedule(date: any, competitionId: any)
{
    // Get the Competition (OCM) schedule
    let ghostCompetitionSchedule;

    // Request by compedtitionId
    if(competitionId)
    {
        ghostCompetitionSchedule = await prisma.oCMEvent.findFirst({
            where: {
                competitionId: competitionId
            },
            orderBy: {
                competitionId: 'desc'
            }
        });
    }
    // Request by date
    else
    {
        ghostCompetitionSchedule = await prisma.oCMEvent.findFirst({
            where: {
                // qualifyingPeriodStartAt is less than current date
                qualifyingPeriodStartAt: { lte: Number(date) },
    
                // competitionEndAt is greater than current date
                competitionEndAt: { gte: Number(date) },
            }
        });
    }

    // Other variable
    let competitionSchedule;
    let lastCompetitionId: number = 0;
    let additionalCompetitionMsg = {};

    // Currently no Active Competition (OCM) Event.. Getting Previous Competition (OCM) Event
    let pastEvent = 0;
    if(!(ghostCompetitionSchedule))
    {
        ghostCompetitionSchedule = await prisma.oCMEvent.findFirst({
            orderBy:{
                competitionId: 'desc'
            }
        });

        pastEvent = 1;
    }
    
    // Previous / Current Competition (OCM) available
    if(ghostCompetitionSchedule)
    {
        console.log('Ghost Competition (OCM) Available');

        let pastDay = date - ghostCompetitionSchedule.competitionEndAt;

        if(pastDay < 604800)
        {
            // Creating GhostCompetitionSchedule
            competitionSchedule = wm.wm.protobuf.GhostCompetitionSchedule.create({ 

                // Competition ID
                competitionId: ghostCompetitionSchedule.competitionId,

                // Competition Qualifying Start Timestamp
                qualifyingPeriodStartAt: ghostCompetitionSchedule.qualifyingPeriodStartAt, 

                // Competition Qualifying Close Timestamp
                qualifyingPeriodCloseAt: ghostCompetitionSchedule.qualifyingPeriodCloseAt,

                // Competition (Main Draw) Start Timestamp
                competitionStartAt: ghostCompetitionSchedule.competitionStartAt, 

                // Competition (Main Draw) Close Timestamp
                competitionCloseAt: ghostCompetitionSchedule.competitionCloseAt, 

                // Competition (Main Draw) End Timestamp
                competitionEndAt: ghostCompetitionSchedule.competitionEndAt, 

                // Competition (Main Draw) length per periods
                lengthOfPeriod: ghostCompetitionSchedule.lengthOfPeriod, 

                // Competition (Main Draw) interval (for tallying) per periods
                lengthOfInterval: ghostCompetitionSchedule.lengthOfInterval, 

                // Area for the Competition Event (GID_RUNAREA_*)
                area: ghostCompetitionSchedule.area, 

                // idk what this is
                minigamePatternId: ghostCompetitionSchedule.minigamePatternId 
            });
        }

        // It's previous Competition (OCM) event
        if(pastEvent === 1)
        {
            // Get current date
			let dates = Math.floor(new Date().getTime() / 1000);

            let lastScheduleCompetitionId = await prisma.oCMEvent.findFirst({
                where: {
                    competitionCloseAt: { lte: dates }
                },
                orderBy:{
                    competitionId: 'desc'
                }
            });
    

            lastCompetitionId = lastScheduleCompetitionId?.competitionId || 0;
        }

        // Competition (OCM) Response Message
        additionalCompetitionMsg = {
            latestCompetitionId: lastCompetitionId,
            competitionSchedule: competitionSchedule,
        }
    }

    return { additionalCompetitionMsg, competitionSchedule }
}

// Get Wangan Tournament Date
export async function koshienSchedule(date: any, koshienId: any)
{
    // Get the Wangan Tournament schedule
    let ghostKoshienDate;

    // Request by koshienId
    if(koshienId)
    {
        ghostKoshienDate = await prisma.ghostKoshienEvent.findFirst({
            where: {
                koshienId: koshienId
            },
            orderBy: {
                koshienId: 'desc'
            }
        });
    }
    // Request by date
    else
    {
        ghostKoshienDate = await prisma.ghostKoshienEvent.findFirst({
            where: {
                // qualifyingFirstPeriodStartAt is less than current data
                qualifyingFirstPeriodStartAt: { lte: Number(date) },

                //aftereventEndAt is greater than current date
                aftereventEndAt: { gte: Number(date) },
            }
        });
    }

    // Other variable
    let ghostKoshienSchedule;
    let ghostKoshienInfo;
    let ghostKoshienPrize;
    let ghostKoshienWonShop;
    let ghostKoshienEventWasHeld: boolean = true;
    let previousKoshienId;
    let additionalGhostKoshienMsg = {};

    // Currently no Active Wangan Tournament Event.. Getting Previous Wangan Tournament Event
    let pastEvent = 0;
    if(!(ghostKoshienDate))
    {
        ghostKoshienDate = await prisma.ghostKoshienEvent.findFirst({
            orderBy:{
                koshienId: 'desc'
            }
        });

        pastEvent = 1;
    }

    let firstParticipationPrize = await prisma.ghostKoshienPrize.create({
        data: {
            category: 18,
            itemId: 5,
            amount: 1
        }
    });

    let specialtitle = "Wangan Tournament Champion";
    let shopname = Config.getConfig().shopName;
    
    // Previous / Current Wangan Tournament available
    if(ghostKoshienDate)
    {
        console.log('Ghost Wangan Tournament Available');

        let pastDay = date - ghostKoshienDate.aftereventEndAt;

        if(pastDay < 604800)
        {
            // Creating ghostKoshienSchedule
            ghostKoshienSchedule = wm.wm.protobuf.GhostKoshienSchedule.create({
                koshienId: ghostKoshienDate.koshienId,
                qualifyingFirstPeriodStartAt: ghostKoshienDate.qualifyingFirstPeriodStartAt,
                qualifyingFirstPeriodCloseAt: ghostKoshienDate.qualifyingFirstPeriodCloseAt,
                qualifyingSecondPeriodStartAt: ghostKoshienDate.qualifyingSecondPeriodStartAt,
                qualifyingSecondPeriodCloseAt: ghostKoshienDate.qualifyingSecondPeriodCloseAt,
                regionFinalStartAt: ghostKoshienDate.regionFinalStartAt,
                regionFinalCloseAt: ghostKoshienDate.regionFinalCloseAt,
                koshienStartAt: ghostKoshienDate.koshienStartAt,
                koshienCloseAt: ghostKoshienDate.koshienCloseAt,
                lengthOfPeriod: ghostKoshienDate.lengthOfPeriod,
                lengthOfInterval: ghostKoshienDate.lengthOfInterval,
                area: ghostKoshienDate.area,
                aftereventStartAt: ghostKoshienDate.aftereventStartAt,
                aftereventEndAt: ghostKoshienDate.aftereventEndAt
            });

            // Creating ghostKoshienWonShop
            ghostKoshienWonShop = wm.wm.protobuf.GhostKoshienWonShop.create({
                koshienId: koshienId,
                shopName: shopname,
                rank: 5
            })

            // Creating ghostKoshienPrize
            ghostKoshienPrize = wm.wm.protobuf.GhostKoshienPrize.create({
                firstParticipationPrize: firstParticipationPrize,
                secondParticipationPrize: firstParticipationPrize,
                regionParticipationPrize: firstParticipationPrize,
                participationPrize: firstParticipationPrize,
                firstMvpPrize: firstParticipationPrize,
                secondMvpPrize: firstParticipationPrize,
                regionMvpPrize: firstParticipationPrize,
                mvpPrize: firstParticipationPrize,
                winnerPrize: firstParticipationPrize,
                secondPlacePrize: firstParticipationPrize,
                aftereventRivalMarker: firstParticipationPrize,
                aftereventSpecialTitle: specialtitle,
            })

            // Creating ghostKoshienInfo
            ghostKoshienInfo = wm.wm.protobuf.RegisterSystemInfoResponse.GhostKoshienInfo.create({
                koshienSchedule: ghostKoshienSchedule,
                koshienPrize: ghostKoshienPrize,
                reception: true,
                isKoshienShop: true,
                qualified: true
            })
        }

         // It's previous Competition (Wangan Tournament) event
         if(pastEvent === 1)
         {
             // Get current date
             let dates = Math.floor(new Date().getTime() / 1000);
 
             let lastScheduleKoshienId = await prisma.ghostKoshienEvent.findFirst({
                 where: {
                     aftereventEndAt: { lte: dates }
                 },
                 orderBy:{
                     koshienId: 'desc'
                 }
             });
     
 
             previousKoshienId = lastScheduleKoshienId?.koshienId || 0;
         }

        // Wangan Tournament Respnose Message
        additionalGhostKoshienMsg = {
            koshienWonShopName: ghostKoshienWonShop,
            koshienInfo: ghostKoshienInfo,
            koshienEventWasHeld: ghostKoshienEventWasHeld,
            specialPresentItem: firstParticipationPrize,
            previousKoshienId: previousKoshienId,
            previousKoshienPrize: null
        }
    }

    return { additionalGhostKoshienMsg, koshienSchedule }
}