import { Application } from "express";
import { Module } from "../module";
import { prisma } from "..";
import { User } from "@prisma/client";
import Long from "long";

// Import Proto
import * as wm from "../wmmt/wm5.proto";

// Import Util
import * as common from "./util/common";

// Import Config
import { Config } from "../config";
import { FULL_TUNE_TICKET_CATEGORY } from "./users";


export default class CarModule extends Module {
    register(app: Application): void {

        // Leave a team. Team membership is stored on each member car because
        // this schema has no separate Team table.
        app.post('/method/leave_team', async (req, res) => {
            try {
                const body = wm.wm5.protobuf.LeaveTeamRequest.decode(req.body);
                const userId = Number(body.userId);
                if (!Number.isInteger(userId) || userId <= 0) {
                    const message = wm.wm5.protobuf.LeaveTeamResponse.encode({
                        error: wm.wm5.protobuf.ErrorCode.ERR_REQUEST
                    });
                    common.sendResponse(message, res);
                    return;
                }

                const userCars = await prisma.car.findMany({
                    where: { userId },
                    select: { carId: true, teamId: true }
                });
                if (userCars.length === 0) {
                    const message = wm.wm5.protobuf.LeaveTeamResponse.encode({
                        error: wm.wm5.protobuf.ErrorCode.ERR_NOT_FOUND
                    });
                    common.sendResponse(message, res);
                    return;
                }

                const hadTeam = userCars.some(car => car.teamId !== null);
                if (hadTeam) {
                    await prisma.car.updateMany({
                        where: { userId },
                        data: {
                            teamId: null,
                            teamName: null,
                            teamSticker: false,
                            teamStickerFont: null,
                            teamDecoration: null,
                            teamDecorationColor: null
                        }
                    });
                }

                console.log(`leave_team: user=${userId}, hadTeam=${hadTeam}`);
                const message = wm.wm5.protobuf.LeaveTeamResponse.encode({
                    error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS
                });
                common.sendResponse(message, res);
            } catch (e) {
                console.error('leave_team error:', e);
                res.status(500).end();
            }
        });

        // Join a team. Team membership is stored on each member car because
        // this schema has no separate Team table.
        app.post('/method/join_team', async (req, res) => {
            try {
                const body = wm.wm5.protobuf.JoinTeamRequest.decode(req.body);
                const userId = Number(body.userId);
                const teamId = Number(body.teamId);
                if (!Number.isInteger(userId) || userId <= 0 || !Number.isInteger(teamId) || teamId <= 0) {
                    const message = wm.wm5.protobuf.JoinTeamResponse.encode({
                        error: wm.wm5.protobuf.ErrorCode.ERR_REQUEST
                    });
                    common.sendResponse(message, res);
                    return;
                }

                const targetTeamCar = await prisma.car.findFirst({
                    where: { teamId },
                    select: { teamId: true, teamName: true }
                });
                if (!targetTeamCar) {
                    const message = wm.wm5.protobuf.JoinTeamResponse.encode({
                        error: wm.wm5.protobuf.ErrorCode.ERR_NOT_FOUND
                    });
                    common.sendResponse(message, res);
                    return;
                }

                const userCars = await prisma.car.findMany({
                    where: { userId },
                    select: { teamId: true }
                });
                if (userCars.length === 0) {
                    const message = wm.wm5.protobuf.JoinTeamResponse.encode({
                        error: wm.wm5.protobuf.ErrorCode.ERR_NOT_FOUND
                    });
                    common.sendResponse(message, res);
                    return;
                }

                const currentTeamIds = Array.from(new Set(userCars.map(car => car.teamId).filter((id): id is number => id !== null)));
                if (currentTeamIds.length > 0 && currentTeamIds.some(id => id !== teamId)) {
                    const message = wm.wm5.protobuf.JoinTeamResponse.encode({
                        error: wm.wm5.protobuf.ErrorCode.ERR_TEAM_LOCKED
                    });
                    common.sendResponse(message, res);
                    return;
                }

                await prisma.car.updateMany({
                    where: { userId },
                    data: {
                        teamId,
                        teamName: targetTeamCar.teamName,
                        teamSticker: false,
                        teamStickerFont: 0,
                        teamDecoration: 0,
                        teamDecorationColor: 0
                    }
                });

                console.log(`join_team: user=${userId}, teamId=${teamId}, name=${JSON.stringify(targetTeamCar.teamName)}`);
                const message = wm.wm5.protobuf.JoinTeamResponse.encode({
                    error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS
                });
                common.sendResponse(message, res);
            } catch (e) {
                console.error('join_team error:', e);
                res.status(500).end();
            }
        });

        // Update team settings. Team data is stored on member cars because
        // this schema has no separate Team table.
        app.post('/method/update_team', async (req, res) => {
            try {
                const body = wm.wm5.protobuf.UpdateTeamRequest.decode(req.body);
                const userId = Number(body.userId);
                if (!Number.isInteger(userId) || userId <= 0) {
                    const message = wm.wm5.protobuf.UpdateTeamResponse.encode({
                        error: wm.wm5.protobuf.ErrorCode.ERR_REQUEST
                    });
                    common.sendResponse(message, res);
                    return;
                }

                const memberCar = await prisma.car.findFirst({
                    where: { userId, teamId: { not: null } },
                    select: { teamId: true }
                });
                if (!memberCar || memberCar.teamId === null) {
                    const message = wm.wm5.protobuf.UpdateTeamResponse.encode({
                        error: wm.wm5.protobuf.ErrorCode.ERR_NOT_FOUND
                    });
                    common.sendResponse(message, res);
                    return;
                }

                const updateData: any = {};
                if (body.teamStickerFont !== undefined && body.teamStickerFont !== null) {
                    updateData.teamStickerFont = body.teamStickerFont;
                }
                if (Object.keys(updateData).length > 0) {
                    await prisma.car.updateMany({
                        where: { teamId: memberCar.teamId },
                        data: updateData
                    });
                }

                // The current schema has no persisted `closed` team field.
                // Accept it for protocol compatibility and retain the team data.
                console.log(`update_team: user=${userId}, teamId=${memberCar.teamId}, stickerFont=${body.teamStickerFont}, closed=${body.closed}`);
                const message = wm.wm5.protobuf.UpdateTeamResponse.encode({
                    error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS
                });
                common.sendResponse(message, res);
            } catch (e) {
                console.error('update_team error:', e);
                res.status(500).end();
            }
        });

        // Search teams. Team data is stored on member cars because this
        // schema has no separate Team table.
        app.post('/method/search_team', async (req, res) => {
            try {
                const body = wm.wm5.protobuf.SearchTeamRequest.decode(req.body);
                const name = (body.name || '').trim();
                const placeId = (body.placeId || '').trim();
                const where: any = { teamId: { not: null } };
                if (name) where.teamName = { contains: name };
                if (placeId) where.lastPlayedPlace = { placeId };

                const teamCars = await prisma.car.findMany({
                    where,
                    include: { lastPlayedPlace: true },
                    orderBy: { carId: 'asc' },
                    take: 500
                });
                const teamIds = Array.from(new Set(teamCars.map(car => car.teamId).filter((id): id is number => id !== null)));
                const teams = teamIds.map(teamId => {
                    const teamCarsForId = teamCars.filter(car => car.teamId === teamId);
                    const leader = teamCarsForId[0];
                    const place = leader.lastPlayedPlace;
                    return {
                        teamId,
                        name: leader.teamName || '',
                        numOfMembers: Array.from(new Set(teamCarsForId.map(car => car.userId))).length,
                        numOfMemberCars: teamCarsForId.length,
                        leaderUserId: leader.userId,
                        leaderCarName: leader.name,
                        leaderRegionId: leader.regionId,
                        stickerFont: leader.teamStickerFont || 0,
                        fullfilled: false,
                        closed: false,
                        recruitmentSuspended: false,
                        createdAt: leader.lastPlayedAt || 0,
                        homePlace: {
                            placeId: place?.placeId || Config.getConfig().placeId || 'JPN0123',
                            regionId: place?.regionId || Number(Config.getConfig().regionId) || 1,
                            shopName: place?.shopName || Config.getConfig().shopName || 'Bayshore',
                            country: place?.country || Config.getConfig().country || 'JPN'
                        }
                    };
                });
                const nameMatchedTeam = name
                    ? teams.find(team => team.name === name)
                    : undefined;

                console.log(`search_team: name=${JSON.stringify(name)}, placeId=${JSON.stringify(placeId)}, results=${teams.length}`);
                const message = wm.wm5.protobuf.SearchTeamResponse.encode({
                    error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
                    teams,
                    nameMatchedTeam
                });
                common.sendResponse(message, res);
            } catch (e) {
                console.error('search_team error:', e);
                res.status(500).end();
            }
        });

        // Load team members. Team data is stored on member cars because this
        // schema has no separate Team table.
        app.post('/method/load_team_members', async (req, res) => {
            try {
                const body = wm.wm5.protobuf.LoadTeamMembersRequest.decode(req.body);
                const teamId = Number(body.teamId);
                if (!Number.isInteger(teamId) || teamId <= 0) {
                    const message = wm.wm5.protobuf.LoadTeamMembersResponse.encode({
                        error: wm.wm5.protobuf.ErrorCode.ERR_REQUEST,
                        members: []
                    });
                    common.sendResponse(message, res);
                    return;
                }

                const teamCars = await prisma.car.findMany({
                    where: { teamId },
                    include: { lastPlayedPlace: true },
                    orderBy: { carId: 'asc' }
                });
                if (teamCars.length === 0) {
                    const message = wm.wm5.protobuf.LoadTeamMembersResponse.encode({
                        error: wm.wm5.protobuf.ErrorCode.ERR_NOT_FOUND,
                        members: []
                    });
                    common.sendResponse(message, res);
                    return;
                }

                const userIds = Array.from(new Set(teamCars.map(car => car.userId)));
                const users = await prisma.user.findMany({
                    where: { id: { in: userIds } },
                    select: { id: true, carOrder: true }
                });
                const carOrderByUser = new Map(users.map(user => [user.id, user.carOrder]));
                const selectPrimaryCar = (cars: any[], userId: number) => {
                    const order = carOrderByUser.get(userId) || [];
                    return cars.find(car => order.indexOf(car.carId) >= 0) || cars[0];
                };
                const members = userIds.map(userId => {
                    const ownedTeamCars = teamCars.filter(car => car.userId === userId);
                    const car = selectPrimaryCar(ownedTeamCars, userId);
                    return {
                        userId,
                        car: wm.wm5.protobuf.Car.fromObject(car as any),
                        numOfOwnedCars: ownedTeamCars.length
                    };
                });
                const leader = selectPrimaryCar(teamCars, teamCars[0].userId);
                const place = leader.lastPlayedPlace;
                const team = {
                    teamId,
                    name: leader.teamName || '',
                    numOfMembers: members.length,
                    numOfMemberCars: teamCars.length,
                    leaderUserId: leader.userId,
                    leaderCarName: leader.name,
                    leaderRegionId: leader.regionId,
                    stickerFont: leader.teamStickerFont || 0,
                    fullfilled: false,
                    closed: false,
                    recruitmentSuspended: false,
                    createdAt: leader.lastPlayedAt || 0,
                    homePlace: {
                        placeId: place?.placeId || Config.getConfig().placeId || 'JPN0123',
                        regionId: place?.regionId || Number(Config.getConfig().regionId) || 1,
                        shopName: place?.shopName || Config.getConfig().shopName || 'Bayshore',
                        country: place?.country || Config.getConfig().country || 'JPN'
                    }
                };

                console.log(`load_team_members: teamId=${teamId}, members=${members.length}`);
                const message = wm.wm5.protobuf.LoadTeamMembersResponse.encode({
                    error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
                    team,
                    members
                });
                common.sendResponse(message, res);
            } catch (e) {
                console.error('load_team_members error:', e);
                res.status(500).end();
            }
        });

        // Create a team. Team data is stored on each member car because this
        // schema has no separate Team table.
        app.post('/method/create_team', async (req, res) => {
            try {
                const body = wm.wm5.protobuf.CreateTeamRequest.decode(req.body);
                const teamName = (body.teamName || '').trim();
                const userId = Number(body.userId);

                if (!teamName || !Number.isInteger(userId) || userId <= 0) {
                    const message = wm.wm5.protobuf.CreateTeamResponse.encode({
                        error: wm.wm5.protobuf.ErrorCode.ERR_REQUEST
                    });
                    common.sendResponse(message, res);
                    return;
                }

                const existing = await prisma.car.findFirst({ where: { teamName } });
                if (existing) {
                    const message = wm.wm5.protobuf.CreateTeamResponse.encode({
                        error: wm.wm5.protobuf.ErrorCode.ERR_NAME_CONFLICTED
                    });
                    common.sendResponse(message, res);
                    return;
                }

                const userRecord = await prisma.user.findUnique({
                    where: { id: userId },
                    select: { carOrder: true }
                });
                const leaderCars = await prisma.car.findMany({
                    where: { userId },
                    include: { lastPlayedPlace: true },
                    orderBy: { carId: 'asc' }
                });
                const leader = leaderCars.find(car => (userRecord?.carOrder || []).indexOf(car.carId) >= 0) || leaderCars[0];
                if (!leader) {
                    const message = wm.wm5.protobuf.CreateTeamResponse.encode({
                        error: wm.wm5.protobuf.ErrorCode.ERR_NOT_FOUND
                    });
                    common.sendResponse(message, res);
                    return;
                }

                const latestTeam = await prisma.car.findFirst({
                    where: { teamId: { not: null } },
                    orderBy: { teamId: 'desc' },
                    select: { teamId: true }
                });
                const teamId = (latestTeam?.teamId || 0) + 1;
                await prisma.car.updateMany({
                    where: { userId },
                    data: {
                        teamId,
                        teamName,
                        teamSticker: false,
                        teamStickerFont: 0,
                        teamDecoration: 0,
                        teamDecorationColor: 0
                    }
                });

                const place = leader.lastPlayedPlace;
                const homePlace = {
                    placeId: place?.placeId || Config.getConfig().placeId || 'JPN0123',
                    regionId: place?.regionId || Number(Config.getConfig().regionId) || 1,
                    shopName: place?.shopName || Config.getConfig().shopName || 'Bayshore',
                    country: place?.country || Config.getConfig().country || 'JPN'
                };
                const team = {
                    teamId,
                    name: teamName,
                    numOfMembers: 1,
                    numOfMemberCars: 1,
                    leaderUserId: userId,
                    leaderCarName: leader.name,
                    leaderRegionId: leader.regionId,
                    stickerFont: 0,
                    fullfilled: false,
                    closed: false,
                    recruitmentSuspended: false,
                    createdAt: Number(body.timestamp) || Math.floor(Date.now() / 1000),
                    homePlace
                };

                console.log(`create_team: user=${userId}, teamId=${teamId}, name=${JSON.stringify(teamName)}`);
                const message = wm.wm5.protobuf.CreateTeamResponse.encode({
                    error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
                    team,
                    teamCarId: leader.carId
                });
                common.sendResponse(message, res);
            } catch (e) {
                console.error('create_team error:', e);
                res.status(500).end();
            }
        });

        // Check whether a team name is available.
        // Team names are stored on Car because this schema has no separate Team table.
        app.post('/method/check_team_name', async (req, res) => {
            try {
                const body = wm.wm5.protobuf.CheckTeamNameRequest.decode(req.body);
                const teamName = (body.teamName || '').trim();
                let error = wm.wm5.protobuf.ErrorCode.ERR_SUCCESS;

                if (teamName.length === 0) {
                    error = wm.wm5.protobuf.ErrorCode.ERR_REQUEST;
                } else {
                    const existing = await prisma.car.findFirst({
                        where: { teamName }
                    });
                    if (existing) error = wm.wm5.protobuf.ErrorCode.ERR_NAME_CONFLICTED;
                }

                console.log(`check_team_name: name=${JSON.stringify(teamName)}, error=${error}`);
                const message = wm.wm5.protobuf.CheckTeamNameResponse.encode({ error });
                common.sendResponse(message, res);
            } catch (e) {
                console.error('check_team_name error:', e);
                res.status(500).end();
            }
        });

        // Load Car
		app.post('/method/load_car', async (req, res) => {

            // Get the request body for the load car request
			let body = wm.wm5.protobuf.LoadCarRequest.decode(req.body);

            // Get the car (required data only) with the given id
			let car = await prisma.car.findFirst({
				where: {
					carId: body.carId
				},
				include: {
					setting: true,
					ownedItems: true,
					gtWing: true,
					lastPlayedPlace: true,
				}
			});

			// Convert the database lose bits to a Long
			let longLoseBits = Long.fromString(car!.stLoseBits.toString());

            // Response data
				let msg = {
					error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
					car: {
						...car!,
						trophyCount: car!.rgWinCount, // Map rgWinCount to trophyCount
					},
					...car!,
					trophyCount: car!.rgWinCount, // Map rgWinCount to trophyCount
					stLoseBits: longLoseBits,
					ownedItems: car!.ownedItems,
					announceEventModePrize: false,
				};

            // Generate the load car response message
			let message = wm.wm5.protobuf.LoadCarResponse.encode(msg);

			// Send the response
            common.sendResponse(message, res);
		});


        // Create new car
		app.post('/method/create_car', async (req, res) => {

			// Get the request body for the create car request
			let body = wm.wm5.protobuf.CreateCarRequest.decode(req.body);
			
			// Trim Mojibake (see common.sanitizeCardChipId for why this is
			// done this way and not with a literal string match - it must
			// match the exact same normalization used in users.ts or the
			// same physical card can end up looking like two different
			// users/cars between requests)
			body.cardChipId = common.sanitizeCardChipId(body.cardChipId);

			// Get the current date/time (unix epoch)
			let date = Math.floor(new Date().getTime() / 1000)

			// Retrieve user from card chip / user id
			let user: User | null;

			// User ID provided, use that
			if (body.userId) 
			{
				user = await prisma.user.findFirst({
					where: {
						id: body.userId
					},
				});
			} 
			else { // No user id, use card chip
				user = await prisma.user.findFirst({
					where: {
						chipId: body.cardChipId,
						accessCode: body.accessCode
					},
				})
			}

			// User not found, terminate
			if (!user) throw new Error();

			// Generate blank car settings object
			let settings = await prisma.carSettings.create({
				data: {}
			});

			// Generate blank car state object
			let state = await prisma.carState.create({
				data: {}
			})

			// Generate blank car gtWing object
			let gtWing = await prisma.carGTWing.create({
				data: {}
			})

			// Determine car tune level.
			//
			// 0: Stock Tune
			// 1: Basic Tune (600 HP) - granted via the "Discarded Card" bonus
			// 2: Fully Tuned (830 HP) - granted via giftCarsFullyTuned config,
			//    or by consuming one of the user's Full-Tune Tickets
			//
			// FIX: the old code ignored `body.method` (CarCreationMethod) - the
			// field the game client actually uses to say *why* this car is
			// being created (CAR_NEW / CAR_HP600 / CAR_COUPON / etc.) - and
			// instead guessed the intended tune from `body.car.tunePower == 16`,
			// while defaulting to Fully Tuned for everything else. In practice
			// this meant every new car ended up Fully Tuned regardless of the
			// giftCarsFullyTuned config or whether the user actually had any
			// Full-Tune Tickets, and the "Discarded Card" 600HP path was never
			// reliably distinguished either.
			let tune = 0;
			let tuneOpts = Config.getConfig().gameOptions;
			let consumedFullTuneTicket = false;

			if (body.method === wm.wm5.protobuf.CarCreationMethod.CAR_HP600) {
				// Player used their "Discarded Card" bonus - 600 HP starting car.
				tune = 1;
			} else if (tuneOpts.giftCarsFullyTuned === 1) {
				// Server-wide policy: every new car is Fully Tuned.
				tune = 2;
			} else {
				// Otherwise, only Fully Tune if the user has a Full-Tune Ticket
				// available, and consume exactly one.
				let ticket = await prisma.userItem.findFirst({
					where: { userId: user.id, category: FULL_TUNE_TICKET_CATEGORY }
				});

				if (ticket) {
					tune = 2;
					consumedFullTuneTicket = true;
					await prisma.userItem.delete({ where: { userItemId: ticket.userItemId } });
					console.log(`Consumed 1 Full-Tune Ticket for user ${user.id} (car ${body.car.name})`);
				}
				// else: tune stays 0 (Stock) - no ticket, no blanket policy.
			}

			// Randomize regionId
			let randomRegionId: number = 18;
			for(let i=0; i<5; i++)
			{
				randomRegionId = Math.floor(Math.random() * 47) + 1;
			}

			
			// Check Team
			let checkTeam = await prisma.car.findFirst({
				where:{
					userId: user.id
				}
			})
			let additionalTeamInsert = {};

			if(checkTeam?.teamId !== null && checkTeam?.teamId !== undefined)
			{
				additionalTeamInsert = {
					teamId: checkTeam.teamId,
					teamName: checkTeam.teamName,
					teamDecoration: checkTeam.teamDecoration,
					teamDecorationColor: checkTeam.teamDecorationColor,
					teamSticker: checkTeam.teamSticker,
					teamStickerFont: checkTeam.teamStickerFont
				}
			}
			
			// Default car values
			let carInsert = {
				userId: user.id,
				manufacturer: body.car.manufacturer!,
				defaultColor: body.car.defaultColor!,
				model: body.car.model!,
				visualModel: body.car.visualModel!,
				name: body.car.name!,
				title: body.car.title!,
				level: body.car.level!,
				tunePower: body.car.tunePower!,
				tuneHandling: body.car.tuneHandling!,
				carSettingsDbId: settings.dbId,
				carStateDbId: state.dbId,
				carGTWingDbId: gtWing.dbId,
				regionId: randomRegionId,
				lastPlayedAt: date,
				lastPlayedPlaceId: 1, // Server Default

					shopPoint : 0,
					shopGrade : 1,
			};
			
			// Additional car values (for basic / full tune)
			let additionalInsert = {}

			// Switch on tune status
			switch(tune)
			{
				// 0: Stock, nothing extra

				case 1: // Basic Tune

					// Updated default values
					carInsert.level = 7; // C4 (The bomb has been planted)
					carInsert.tunePower = 16; // 720 HP
					carInsert.tuneHandling = 16; // 720 HP
	
					// Additional basic tune values
					additionalInsert = {
						ghostLevel: 9,
						stClearBits: 0,
						stLoseBits: 0,
						stClearCount: 60,
						stClearDivCount: 3,
						stConsecutiveWins: 60,
						stConsecutiveWinsMax: 60
					};
					break;

				case 2: // Fully Tuned

					// Updated default values
					carInsert.level = 7; // C4 (The bomb has been planted)
					carInsert.tunePower = 16; // 720 HP
					carInsert.tuneHandling = 16; // 720 HP

					// Additional full tune values
					additionalInsert = {
						ghostLevel: 9,
						stClearBits: 0,
						stLoseBits: 0,
						stClearCount: 60,
						stClearDivCount: 3,
						stConsecutiveWins: 60,
						stConsecutiveWinsMax: 60
					};
			}

			// Insert the car into the database
			let car = await prisma.car.create({
				data: {
					...carInsert,
					...additionalInsert,
				}
			});

			// Get the user's current car order
			let carOrder = user.carOrder;

			// Add the new car to the front of the id
			carOrder.unshift(car.carId);

			// Add the car to the front of the order
			await prisma.user.update({
				where: {
					id: user.id
				}, 
				data: {
					carOrder: carOrder
				}
			});

			console.log(`Created new car ${car.name} with ID ${car.carId}`);

			// =====================================================
			// Grant rewards on new car registration
			// =====================================================
			const opts = Config.getConfig().gameOptions;
			
			const grantItems = async (category: number, count: number | undefined) => {
				if (count && count > 0) {
					console.log(`Granting ${count} items for category ${category} to car ${car.carId}`);
					for (let i = 1; i <= count; i++) {
						await prisma.carItem.create({
							data: {
								carId: car.carId,
								category: category,
								itemId: i,
								amount: 1
							}
						});
					}
				}
			};

			// Mapping config keys to categories
			await grantItems(15, opts.grantMeterToNewcar); // Meter
			await grantItems(11, opts.grantNameplateToNewcar); // Nameplate
			await grantItems(1, opts.grantCustomcolorTonewCar); // Custom Color
			await grantItems(2, opts.grantAerofullsetTonewCar); // Aero Full Set
			await grantItems(3, opts.grantAeroTonewCar); // Aero
			await grantItems(4, opts.grantBonnetTonewCar); // Bonnet
			await grantItems(5, opts.grantWingTonewCar); // Wing
			await grantItems(6, opts.grantWheelTonewCar); // Wheel
			await grantItems(7, opts.grantMirrorTonewCar); // Mirror
			await grantItems(8, opts.grantNeonTonewCar); // Neon
			await grantItems(9, opts.grantTrunkTonewCar); // Trunk
			await grantItems(10, opts.grantNumberplateTonewCar); // Numberplate
			await grantItems(12, opts.grantGTWingTonewCar); // GT Wing
			await grantItems(13, opts.grantAuraVSTonewCar); // Aura VS
			await grantItems(14, opts.grantWindowsDecorationTonewCar); // Windows Decoration
			await grantItems(16, opts.grantRivalMarkerTonewCar); // Rival Marker
			await grantItems(17, opts.grantStampTonewCar); // Stamp
			await grantItems(18, opts.grantBGMTonewCar); // BGM

			// Also support createCarRewards if present
			if (opts.createCarRewards && opts.createCarRewards.length > 0) {
				for (let reward of opts.createCarRewards) {
					await prisma.carItem.create({
						data: {
							carId: car.carId,
							category: reward.category,
							itemId: reward.itemId,
							amount: reward.amount ?? 1
						}
					});
				}
			}

			// Determine carCoupon type
			let giftCarsTicket = opts.giftCarsTicketToNewUsers;
			let carCouponType = (giftCarsTicket === 1)
				? wm.wm5.protobuf.CarCreationCoupon.CAR_COUPON_HP600
				: wm.wm5.protobuf.CarCreationCoupon.CAR_COUPON_NONE;

			// Response data
            let msg = {
                error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
				carId: car.carId,
				car,
				...carInsert,
				...additionalInsert,
				...additionalTeamInsert,
				rgStamp: 1,
				carCoupon: carCouponType
            }

            // Generate the load car response message
            let message = wm.wm5.protobuf.CreateCarResponse.encode(msg);

            // Send the response
            common.sendResponse(message, res);
        })


        // Saving the certain car update (on saving bannapass screen or after exiting user's detail car data or after editing car dress up on terminal)
		app.post('/method/update_car', async (req, res) => {

			// Get the request body for the update car request
			let body = wm.wm5.protobuf.UpdateCarRequest.decode(req.body);

			// Get the ghost result for the car
			let cars = body?.car;

			// Declare data
			let data : any;

			// Car is set
			if (cars)
			{
				// Get current date
				let date = Math.floor(new Date().getTime() / 1000);

				// Car update data
				data = {
					customColor: common.sanitizeInput(cars.customColor),
					wheel: common.sanitizeInput(cars.wheel),
					wheelColor: common.sanitizeInput(cars.wheelColor), 
					aero: common.sanitizeInput(cars.aero),
					bonnet: common.sanitizeInput(cars.bonnet),
					wing: common.sanitizeInput(cars.wing),
					mirror: common.sanitizeInput(cars.mirror),
					sticker: common.sanitizeInput(cars.sticker),
					stickerColor: common.sanitizeInput(cars.stickerColor),
					sideSticker: common.sanitizeInput(cars.sideSticker),
					neon: common.sanitizeInput(cars.neon),
					trunk: common.sanitizeInput(cars.trunk),
					plate: common.sanitizeInput(cars.plate),
					plateColor: common.sanitizeInput(cars.plateColor),
					plateNumber: common.sanitizeInput(cars.plateNumber),
					specialSticker: common.sanitizeInput(cars.specialSticker),
    				specialStickerColor: common.sanitizeInput(cars.specialStickerColor),
					aura: common.sanitizeInput(cars.aura),
					auraMotif: common.sanitizeInput(cars.auraMotif),
					lastPlayedAt: date,
					teamSticker: cars.teamSticker,
				}

				// Update the car info
				await prisma.car.update({
					where: {
						carId: body.carId
					}, 
					data: data
				})
			}

            // Get the car with the given id
			let car = await prisma.car.findFirst({
				where: {
					carId: body.carId
				},
				include: {
					setting: true,
					gtWing: true,
					lastPlayedPlace: true
				}
			});
			
			// Update the car settings
			await prisma.carSettings.update({
				where: {
					dbId: car?.carSettingsDbId,
				},
				data: {
					...body.setting,
					nameplateFrame: body.setting?.nameplateFrame || 0,
					nameplateFrameColor: body.setting?.nameplateFrameColor || 0
				}
			});

			// FIX: "Discarded Card" (hp600Count) persistence. The client
			// reports its current hp600Count value on this request (and on
			// save_game_result), but the old code never wrote it anywhere - it
			// only ever echoed back whatever was already in the DB (always 0
			// for new users), so the Discarded Card feature could never
			// actually progress. hp600Count lives on User, not Car, so update
			// it via the car's owning user.
			if (car && body.hp600Count !== undefined && body.hp600Count !== null) {
				await prisma.user.update({
					where: { id: car.userId },
					data: { hp600Count: body.hp600Count }
				});
			}

			// Get car item (custom color or discarded card)
			if(body.earnedItems.length !== 0)
			{
				console.log('Car Item reward available, continuing ...');

				for(let i=0; i<body.earnedItems.length; i++)
				{
					await prisma.carItem.create({
						data: {
							carId: body.carId,
							category: body.earnedItems[i].category,
							itemId: body.earnedItems[i].itemId,
							amount: 1
						}
					});
				}
			}

			// Update the GT Wing (custom wing) info
			// Get the GT Wing data for the car
			let gtWing = body.car?.gtWing;
			let dataGTWing: any;

			// GT Wing is set
			if (gtWing)
			{
				dataGTWing = {
					pillar: common.sanitizeInput(gtWing.pillar), 
					pillarMaterial: common.sanitizeInput(gtWing.pillarMaterial), 
					mainWing: common.sanitizeInput(gtWing.mainWing), 
					mainWingColor: common.sanitizeInput(gtWing.mainWingColor), 
					wingTip: common.sanitizeInput(gtWing.wingTip), 
					material: common.sanitizeInput(gtWing.material), 
				}

				await prisma.carGTWing.update({
					where: {
						dbId: body.carId
					}, 
					data: dataGTWing
				})
			}
			// Check if this is in getting new custom color screen or not
			else if(body.car?.carId !== null && body.car?.carId !== undefined)
			{
				// GT Wing not set
				if(gtWing === undefined || gtWing === null)
				{
					dataGTWing = {
						pillar: 0, 
						pillarMaterial: 0, 
						mainWing: 0, 
						mainWingColor: 0, 
						wingTip: 0, 
						material: 0, 
					}

					await prisma.carGTWing.update({
						where: {
							dbId: body.carId
						}, 
						data: dataGTWing
					})
				}
			}
			
			// Update Maxi Gold Balance
			if(body.maxiGold !== null && body.maxiGold !== undefined
				&& body.car?.userId !== null && body.car?.userId !== undefined)
			{
				let maxiGold = body.maxiGold;

				await prisma.user.update({
					where:{
						id: body.car.userId
					},
					data:{
						maxiGold: maxiGold
					}
				})
			}

			// Response data
            let msg = {
                error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
            }

			// Encode the response
            let message = wm.wm5.protobuf.UpdateCarResponse.encode(msg);

            // Send the response
            common.sendResponse(message, res);
        })


		// Grant Car Right
		app.post('/method/grant_car_right', async (req, res) => {

			// Get the request body
            let body = wm.wm5.protobuf.GrantCarRightRequest.decode(req.body)

			// TODO: Make this feature working properly
			// This is literally just bare-bones so the shit boots

			// Response data
			let msg = {
				error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
			}

			// Encode the response
			let message = wm.wm5.protobuf.GrantCarRightResponse.encode(msg);

			// Send the response to the client
            common.sendResponse(message, res);
		})


		// Load Car Campaign Info
		app.post('/method/load_car_campaign_info', async (req, res) => {

			// Get the request body
            let body = wm.wm5.protobuf.LoadCarCampaignInfoRequest.decode(req.body)

			// TODO: Make this feature working properly
			// This is literally just bare-bones so the shit boots

			// Response data
			let msg = {
				error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
				carCampaignUserState: wm.wm5.protobuf.CarCampaignUserState.CAR_CAMPAIGN_NOT_ACCEPTED,
				numOfPieces: 0,
				numOfRemainingLotteries: 0,
				lotteryOpenBits: 0
			}

			// Encode the response
			let message = wm.wm5.protobuf.LoadCarCampaignInfoResponse.encode(msg);

			// Send the response to the client
            common.sendResponse(message, res);
		})


		// Accept Car Campaign
		app.post('/method/accept_car_campaign', async (req, res) => {

			// Get the request body
            let body = wm.wm5.protobuf.AcceptCarCampaignRequest.decode(req.body)

			// TODO: Make this feature working properly
			// This is literally just bare-bones so the shit boots

			// Response data
			let msg = {
				error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
			}

			// Encode the response
			let message = wm.wm5.protobuf.AcceptCarCampaignResponse.encode(msg);

			// Send the response to the client
            common.sendResponse(message, res);
		})


		// Save Car Campaign Info
		app.post('/method/save_car_campaign_info', async (req, res) => {

			// Get the request body
            let body = wm.wm5.protobuf.SaveCarCampaignInfoRequest.decode(req.body)

			// TODO: Make this feature working properly
			// This is literally just bare-bones so the shit boots

			// Response data
			let msg = {
				error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
			}

			// Encode the response
			let message = wm.wm5.protobuf.SaveCarCampaignInfoResponse.encode(msg);

			// Send the response to the client
            common.sendResponse(message, res);
		})


		// Rename Car
		app.post('/method/rename_car', async (req, res) => {

			// Get the request body
            let body = wm.wm5.protobuf.RenameCarRequest.decode(req.body)

			// TODO: Make this feature working properly
			// This is literally just bare-bones so the shit boots

			// Response data
			let msg = {
				error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
				userId: 0
			}

			// Encode the response
			let message = wm.wm5.protobuf.RenameCarResponse.encode(msg);

			// Send the response to the client
            common.sendResponse(message, res);
		})
    }
}
